package io.loderunner2099.tv;

import java.net.URI;

/** WebView URL policy, kept independent of Android so it has host-side regression tests. */
final class UrlPolicy {
    private UrlPolicy() {}

    /** HTTPS anywhere; plain HTTP only for an explicitly local development server. */
    static boolean allowed(String url) {
        URI u = parse(url);
        if (u == null || u.getHost() == null || u.getUserInfo() != null || u.getPort() > 65535) return false;
        String scheme = u.getScheme();
        if ("https".equalsIgnoreCase(scheme)) return true;
        if (!"http".equalsIgnoreCase(scheme)) return false;
        String host = u.getHost();
        return "localhost".equalsIgnoreCase(host) || host.toLowerCase().endsWith(".local") || privateIPv4(host);
    }

    /** Compare origins, not just hosts: HTTPS must not downgrade, and ports are part of the trust boundary. */
    static boolean sameOrigin(String url, String home) {
        if (!allowed(url) || !allowed(home)) return false;
        URI a = parse(url), b = parse(home);
        return a.getScheme().equalsIgnoreCase(b.getScheme()) && a.getHost().equalsIgnoreCase(b.getHost())
            && port(a) == port(b);
    }

    private static URI parse(String url) {
        try {
            URI u = new URI(url);
            return u.isAbsolute() && u.getScheme() != null && u.getHost() != null ? u : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static int port(URI u) {
        if (u.getPort() >= 0) return u.getPort();
        return "https".equalsIgnoreCase(u.getScheme()) ? 443 : 80;
    }

    /** Numeric ranges only: a hostname beginning "10." or "192.168." is not a private IP. */
    private static boolean privateIPv4(String host) {
        String[] p = host.split("\\.", -1);
        if (p.length != 4) return false;
        int[] n = new int[4];
        for (int i = 0; i < p.length; i++) {
            if (p[i].isEmpty() || p[i].length() > 3 || p[i].length() > 1 && p[i].charAt(0) == '0') return false;
            for (int j = 0; j < p[i].length(); j++) if (p[i].charAt(j) < '0' || p[i].charAt(j) > '9') return false;
            try { n[i] = Integer.parseInt(p[i]); } catch (NumberFormatException e) { return false; }
            if (n[i] > 255) return false;
        }
        return n[0] == 10 || n[0] == 127 || n[0] == 192 && n[1] == 168
            || n[0] == 172 && n[1] >= 16 && n[1] <= 31;
    }
}
