package io.loderunner2099.tv;

/** Run with android/test-url-policy.sh: no emulator or Android runtime required. */
public final class UrlPolicyTest {
    private static int checks;
    private static void yes(boolean value, String name) {
        checks++;
        if (!value) throw new AssertionError(name);
    }
    private static void no(boolean value, String name) { yes(!value, name); }

    public static void main(String[] args) {
        yes(UrlPolicy.allowed("https://loderunner2099.exe.xyz/tv?app=1"), "production HTTPS");
        yes(UrlPolicy.allowed("http://192.168.1.20:8000/tv?app=1"), "LAN development");
        yes(UrlPolicy.allowed("http://10.20.30.40/tv"), "private 10/8");
        yes(UrlPolicy.allowed("http://172.31.4.5/tv"), "private 172/12");
        yes(UrlPolicy.allowed("http://127.0.0.1:8000/tv"), "loopback");
        yes(UrlPolicy.allowed("http://devbox.local/tv"), "mDNS development");
        no(UrlPolicy.allowed("http://10.attacker.example/tv"), "hostname is not a private IP");
        no(UrlPolicy.allowed("http://192.168.attacker.example/tv"), "lookalike LAN hostname");
        no(UrlPolicy.allowed("http://172.32.0.1/tv"), "outside 172/12");
        no(UrlPolicy.allowed("http://192.168.1.999/tv"), "invalid IPv4");
        no(UrlPolicy.allowed("file:///sdcard/page.html"), "local files");
        no(UrlPolicy.allowed("javascript:alert(1)"), "script URLs");
        no(UrlPolicy.allowed("https://user:pass@loderunner2099.exe.xyz/tv"), "userinfo ambiguity");
        no(UrlPolicy.allowed("/tv?app=1"), "relative URL");

        String home = "https://loderunner2099.exe.xyz/tv?app=1";
        yes(UrlPolicy.sameOrigin("https://loderunner2099.exe.xyz:443/tv?app=1", home), "default port normalization");
        yes(UrlPolicy.sameOrigin("https://loderunner2099.exe.xyz/pad", home), "same-origin controller route");
        no(UrlPolicy.sameOrigin("http://loderunner2099.exe.xyz/tv?app=1", home), "HTTPS downgrade");
        no(UrlPolicy.sameOrigin("https://loderunner2099.exe.xyz:8001/tv?app=1", home), "different port");
        no(UrlPolicy.sameOrigin("https://evil.example/tv?app=1", home), "off-origin redirect");
        no(UrlPolicy.sameOrigin("https://loderunner2099.exe.xyz.evil.example/tv", home), "hostname suffix");
        no(UrlPolicy.sameOrigin("javascript:window.LR2099TV.exit()", home), "bridge from script URL");
        System.out.println("UrlPolicyTest: " + checks + " checks passed");
    }
}
