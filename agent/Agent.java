package fr.lapapeterie.fenetre;

import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.security.ProtectionDomain;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;

/**
 * Agent Java ajoute au jeu par La Papeterie Launcher. Il retouche GLFW (LWJGL), dont les noms sont les memes
 * sur toutes les versions et tous les loaders, pour passer le titre et l'icone de la fenetre par {@link Crochet}.
 */
public final class Agent implements ClassFileTransformer {
    private static final String GLFW = "org/lwjgl/glfw/GLFW";
    private static final String CROCHET = "fr/lapapeterie/fenetre/Crochet";

    public static void premain(String args, Instrumentation instrumentation) {
        try {
            instrumentation.addTransformer(new Agent());
        } catch (Throwable erreur) {
            System.err.println("[La Papeterie] Fenetre non personnalisee : " + erreur);
        }
    }

    @Override
    public byte[] transform(ClassLoader loader, String nom, Class<?> classe, ProtectionDomain domaine, byte[] octets) {
        if (!GLFW.equals(nom)) return null;
        try {
            ClassReader lecteur = new ClassReader(octets);
            ClassWriter sortie = new ClassWriter(lecteur, ClassWriter.COMPUTE_MAXS);
            lecteur.accept(new ClassVisitor(Opcodes.ASM9, sortie) {
                @Override
                public MethodVisitor visitMethod(int acces, String methode, String desc, String signature, String[] exceptions) {
                    MethodVisitor suite = super.visitMethod(acces, methode, desc, signature, exceptions);
                    if (methode.equals("glfwSetWindowTitle") && desc.equals("(JLjava/lang/CharSequence;)V")) return titre(suite);
                    if (methode.equals("glfwCreateWindow") && desc.equals("(IILjava/lang/CharSequence;JJ)J")) return creation(titre(suite));
                    if (methode.equals("glfwSetWindowIcon") && desc.equals("(JLorg/lwjgl/glfw/GLFWImage$Buffer;)V")) return icone(suite);
                    return suite;
                }
            }, 0);
            return sortie.toByteArray();
        } catch (Throwable erreur) {
            System.err.println("[La Papeterie] Fenetre non personnalisee : " + erreur);
            return null;
        }
    }

    /* Au debut de la methode : titre = Crochet.titre(titre). Le titre est le 3e emplacement (apres un long ou deux int). */
    private static MethodVisitor titre(MethodVisitor suite) {
        return new MethodVisitor(Opcodes.ASM9, suite) {
            @Override
            public void visitCode() {
                super.visitCode();
                super.visitVarInsn(Opcodes.ALOAD, 2);
                super.visitMethodInsn(Opcodes.INVOKESTATIC, CROCHET, "titre", "(Ljava/lang/CharSequence;)Ljava/lang/CharSequence;", false);
                super.visitVarInsn(Opcodes.ASTORE, 2);
            }
        };
    }

    /* Avant le retour de glfwCreateWindow : Crochet.fenetreCreee(fenetre, GLFW.class). */
    private static MethodVisitor creation(MethodVisitor suite) {
        return new MethodVisitor(Opcodes.ASM9, suite) {
            @Override
            public void visitInsn(int instruction) {
                if (instruction == Opcodes.LRETURN) {
                    super.visitInsn(Opcodes.DUP2);
                    super.visitLdcInsn(Type.getObjectType(GLFW));
                    super.visitMethodInsn(Opcodes.INVOKESTATIC, CROCHET, "fenetreCreee", "(JLjava/lang/Class;)V", false);
                }
                super.visitInsn(instruction);
            }
        };
    }

    /* Au debut de la methode : images = (GLFWImage.Buffer) Crochet.icone(images, GLFW.class). */
    private static MethodVisitor icone(MethodVisitor suite) {
        return new MethodVisitor(Opcodes.ASM9, suite) {
            @Override
            public void visitCode() {
                super.visitCode();
                super.visitVarInsn(Opcodes.ALOAD, 2);
                super.visitLdcInsn(Type.getObjectType(GLFW));
                super.visitMethodInsn(Opcodes.INVOKESTATIC, CROCHET, "icone", "(Ljava/lang/Object;Ljava/lang/Class;)Ljava/lang/Object;", false);
                super.visitTypeInsn(Opcodes.CHECKCAST, "org/lwjgl/glfw/GLFWImage$Buffer");
                super.visitVarInsn(Opcodes.ASTORE, 2);
            }
        };
    }
}
