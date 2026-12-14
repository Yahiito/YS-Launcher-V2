import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Enumeration;
import java.util.jar.Attributes;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.jar.JarOutputStream;
import java.util.jar.Manifest;
import javax.tools.ToolProvider;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.commons.ClassRemapper;
import org.objectweb.asm.commons.Remapper;

/**
 * Reconstruit src/agent/fenetre.jar, a lancer depuis la racine du depot (JDK 17+) :
 *   java -cp "asm.jar;asm-commons.jar" agent/Build.java asm.jar
 * ASM est copie dans le jar sous un autre nom pour ne pas entrer en conflit avec celui de Fabric ou Forge.
 */
public class Build {
    static final Remapper RENOMMER = new Remapper() {
        @Override
        public String map(String nom) {
            return nom.startsWith("org/objectweb/asm/") ? "fr/lapapeterie/fenetre/asm/" + nom.substring("org/objectweb/asm/".length()) : nom;
        }
    };

    public static void main(String[] args) throws IOException {
        Path classes = Files.createTempDirectory("fenetre");
        int code = ToolProvider.getSystemJavaCompiler().run(null, null, null, "--release", "8", "-encoding", "UTF-8",
                "-cp", args[0], "-d", classes.toString(), "agent/Agent.java", "agent/Crochet.java");
        if (code != 0) System.exit(code);

        Manifest manifeste = new Manifest();
        Attributes a = manifeste.getMainAttributes();
        a.put(Attributes.Name.MANIFEST_VERSION, "1.0");
        a.putValue("Premain-Class", "fr.lapapeterie.fenetre.Agent");
        // Le launcher doit donc garder ce nom de fichier.
        a.putValue("Boot-Class-Path", "fenetre.jar");

        new File("src/agent").mkdirs();
        try (JarOutputStream jar = new JarOutputStream(new FileOutputStream("src/agent/fenetre.jar"), manifeste)) {
            for (File fichier : new File(classes.toFile(), "fr/lapapeterie/fenetre").listFiles()) {
                ajouter(jar, Files.readAllBytes(fichier.toPath()));
            }
            try (JarFile asm = new JarFile(args[0])) {
                for (Enumeration<JarEntry> e = asm.entries(); e.hasMoreElements(); ) {
                    JarEntry entree = e.nextElement();
                    if (!entree.getName().startsWith("org/objectweb/asm/") || !entree.getName().endsWith(".class")) continue;
                    try (InputStream flux = asm.getInputStream(entree)) {
                        ByteArrayOutputStream octets = new ByteArrayOutputStream();
                        flux.transferTo(octets);
                        ajouter(jar, octets.toByteArray());
                    }
                }
            }
        }
    }

    static void ajouter(JarOutputStream jar, byte[] classe) throws IOException {
        ClassReader lecteur = new ClassReader(classe);
        ClassWriter sortie = new ClassWriter(0);
        lecteur.accept(new ClassRemapper(sortie, RENOMMER), 0);
        jar.putNextEntry(new JarEntry(RENOMMER.map(lecteur.getClassName()) + ".class"));
        jar.write(sortie.toByteArray());
        jar.closeEntry();
    }
}
