import java.io.OutputStream;
import java.nio.file.Path;
import java.security.CodeSigner;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Locale;
import java.util.jar.JarFile;

/** Verify the signed AAB before Play processes it. Pin the upload certificate, not the Play app signer. */
final class VerifyUpload {
    static boolean matches(Path path, String expected) throws Exception {
        if (expected == null) return false;
        String pin = expected.replace(":", "").trim();
        if (!pin.matches("[a-fA-F0-9]{64}")) return false;
        boolean manifest = false, bundleConfig = false;
        try (var jar = new JarFile(path.toFile(), true)) {
            var entries = jar.entries();
            var names = new java.util.HashSet<String>();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName();
                if (!names.add(name)) return false;
                if (entry.isDirectory() || name.toUpperCase(Locale.ROOT)
                        .matches("META-INF/(MANIFEST\\.MF|[^/]+\\.(SF|RSA|EC|DSA))")) continue;
                // Reading the entire entry triggers the JDK signature and integrity checks.
                try (var in = jar.getInputStream(entry)) { in.transferTo(OutputStream.nullOutputStream()); }
                CodeSigner[] signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) return false;
                var leaf = signers[0].getSignerCertPath().getCertificates().get(0);
                var digest = MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded());
                if (!MessageDigest.isEqual(HexFormat.of().parseHex(pin), digest)) return false;
                manifest |= name.equals("base/manifest/AndroidManifest.xml");
                bundleConfig |= name.equals("BundleConfig.pb");
            }
        }
        return manifest && bundleConfig;
    }

    public static void main(String[] args) {
        try {
            if (args.length == 1 && matches(Path.of(args[0]), System.getenv("WAYMATE_UPLOAD_CERT_SHA256"))) {
                System.out.println("All bundle entries match the expected upload signer.");
                return;
            }
        } catch (Exception ignored) {
            // Keep signing details, paths and certificate metadata out of build logs.
        }
        System.err.println("Release blocked. Check the bundle signature, contents and trusted upload certificate.");
        System.exit(1);
    }
}
