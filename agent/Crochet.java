package fr.lapapeterie.fenetre;

import java.io.File;
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;

/**
 * Appele depuis GLFW. Charge par le chargeur de demarrage (Boot-Class-Path) : visible de tous les loaders,
 * mais sans acces direct a LWJGL (d'ou la reflexion). En cas d'erreur, la valeur du jeu est gardee.
 */
public final class Crochet {
    private static Object images;

    private Crochet() {}

    /* Seuls les titres "Minecraft..." sont remplaces : un titre choisi avec FancyMenu reste. */
    public static CharSequence titre(CharSequence original) {
        String voulu = System.getProperty("lapapeterie.titre");
        if (voulu == null || original == null || !original.toString().startsWith("Minecraft")) return original;
        return voulu;
    }

    /* Dossier des icones : un fichier "<taille>.rgba" (pixels RGBA) par taille. */
    public static synchronized Object icone(Object original, Class<?> glfw) {
        String dossier = System.getProperty("lapapeterie.icones");
        if (dossier == null) return original;
        try {
            if (images == null) images = charger(new File(dossier), glfw.getClassLoader());
            return images == null ? original : images;
        } catch (Throwable erreur) {
            System.err.println("[La Papeterie] Icone non appliquee : " + erreur);
            return original;
        }
    }

    /*
     * Windows : l icone est posee des la creation, sinon la barre des taches peut garder celle par defaut.
     * glfwSetWindowIcon(fenetre, null) est lui aussi retouche : null devient les images du launcher.
     */
    public static void fenetreCreee(long fenetre, Class<?> glfw) {
        if (fenetre == 0 || System.getProperty("lapapeterie.icones") == null) return;
        if (!System.getProperty("os.name", "").startsWith("Windows")) return;
        try {
            Class<?> images = Class.forName("org.lwjgl.glfw.GLFWImage$Buffer", true, glfw.getClassLoader());
            glfw.getMethod("glfwSetWindowIcon", long.class, images).invoke(null, fenetre, null);
        } catch (Throwable erreur) {
            System.err.println("[La Papeterie] Icone non appliquee : " + erreur);
        }
    }

    private static Object charger(File dossier, ClassLoader loader) throws Exception {
        File[] fichiers = dossier.listFiles((parent, nom) -> nom.matches("\\d+\\.rgba"));
        if (fichiers == null || fichiers.length == 0) return null;
        Class<?> type = Class.forName("org.lwjgl.glfw.GLFWImage", true, loader);
        Object liste = type.getMethod("malloc", int.class).invoke(null, fichiers.length);
        Method element = liste.getClass().getMethod("get", int.class);
        Method remplir = type.getMethod("set", int.class, int.class, ByteBuffer.class);
        for (int i = 0; i < fichiers.length; i++) {
            int taille = Integer.parseInt(fichiers[i].getName().replace(".rgba", ""));
            byte[] octets = Files.readAllBytes(fichiers[i].toPath());
            if (octets.length != taille * taille * 4) return null;
            ByteBuffer pixels = ByteBuffer.allocateDirect(octets.length).order(ByteOrder.nativeOrder());
            pixels.put(octets).flip();
            remplir.invoke(element.invoke(liste, i), taille, taille, pixels);
        }
        return liste;
    }
}
