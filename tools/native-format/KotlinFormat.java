import com.facebook.ktfmt.format.Formatter;
import com.facebook.ktfmt.format.FormattingOptions;
import com.facebook.ktfmt.format.Parser;
import com.facebook.ktfmt.format.TrailingCommaManagementStrategy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.jetbrains.kotlin.com.intellij.lang.ASTNode;
import org.jetbrains.kotlin.psi.KtFile;
import org.jetbrains.kotlin.psi.KtImportDirective;
import org.jetbrains.kotlin.psi.KtNamedDeclaration;
import org.jetbrains.kotlin.psi.KtNamedFunction;
import org.jetbrains.kotlin.psi.KtProperty;
import org.jetbrains.kotlin.psi.KtClassOrObject;
import org.jetbrains.kotlin.com.intellij.psi.PsiElement;
import org.jetbrains.kotlin.com.intellij.psi.util.PsiTreeUtil;

/** Formatter adapter; the real Kotlin PSI is checked before the caller writes any source. */
public final class KotlinFormat {
  private static void append(ASTNode node, StringBuilder out) {
    String type = node.getElementType().toString();
    if (type.equals("WHITE_SPACE") || type.equals("EOL_COMMENT") ||
        type.equals("BLOCK_COMMENT") || (type.equals("KDOC") || type.equals("KDoc")) ||
        type.equals("IMPORT_LIST") || type.equals("SEMICOLON")) return;
    out.append('(').append(type).append(':');
    ASTNode child = node.getFirstChildNode();
    if (child == null) out.append(node.getText().length()).append(':').append(node.getText());
    else for (; child != null; child = child.getTreeNext()) append(child, out);
    out.append(')');
  }
  private static String semantic(String text) {
    KtFile file = Parser.INSTANCE.parse(text);
    StringBuilder result = new StringBuilder();
    List<String> imports = new ArrayList<>();
    for (KtImportDirective value : file.getImportDirectives()) {
      StringBuilder normalized = new StringBuilder();
      append(value.getNode(), normalized);
      imports.add(normalized.toString());
    }
    Collections.sort(imports);
    for (String value : imports) result.append(value);
    append(file.getNode(), result);
    return result.toString();
  }
  private static String sha(String text) throws Exception {
    byte[] bytes = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
    StringBuilder result = new StringBuilder();
    for (byte value : bytes) result.append(String.format("%02x", value & 255));
    return result.toString();
  }
  private static String format(FormattingOptions options, String input) throws Exception {
    String output = Formatter.format(options, input);
    // ktfmt sorts/deduplicates imports even when unused-import removal is disabled.
    // Preserve the exact original import block; this task changes layout, not imports.
    KtFile oldFile = Parser.INSTANCE.parse(input), newFile = Parser.INSTANCE.parse(output);
    if (oldFile.getImportList() != null && newFile.getImportList() != null) {
      var range = newFile.getImportList().getTextRange();
      output = output.substring(0, range.getStartOffset()) + oldFile.getImportList().getText()
          + output.substring(range.getEndOffset());
    }
    return output;
  }
  /** Test-only named declaration fingerprints. Real PSI parses the complete source;
   * unrelated additive declarations are not represented as preserved old bodies. */
  private static void declarations(String source) throws Exception {
    KtFile file = Parser.INSTANCE.parse(source);
    for (KtNamedDeclaration declaration : PsiTreeUtil.collectElementsOfType(file, KtNamedDeclaration.class)) {
      if (!(declaration instanceof KtNamedFunction) && !(declaration instanceof KtProperty)) continue;
      String name = declaration.getName();
      if (name == null) continue;
      boolean local = false;
      for (PsiElement parent = declaration.getParent(); parent != null; parent = parent.getParent()) {
        if (parent instanceof KtNamedFunction) { local = true; break; }
        if (parent instanceof KtClassOrObject) {
          String owner = ((KtClassOrObject) parent).getName();
          name = (owner == null ? "Companion" : owner) + "." + name;
        }
      }
      if (!local) System.out.println(name + "\t" + sha(semantic(declaration.getText())));
    }
  }
  public static void main(String[] args) throws Exception {
    if (args.length == 2 && args[0].equals("--declarations")) {
      declarations(Files.readString(Path.of(args[1]))); return;
    }
    String before = Files.readString(Path.of(args[0]));
    FormattingOptions options = Formatter.META_FORMAT.toBuilder().maxWidth(100)
        .removeUnusedImports(false)
        .trailingCommaManagementStrategy(TrailingCommaManagementStrategy.NONE).build();
    String after = format(options, before);
    String oldTree = semantic(before), newTree = semantic(after);
    if (!oldTree.equals(newTree)) {
      int at = 0;
      while (at < Math.min(oldTree.length(), newTree.length()) && oldTree.charAt(at) == newTree.charAt(at)) at++;
      throw new IllegalStateException("Kotlin PSI changed: " + args[0] + " at " + at + " before=" + oldTree.substring(Math.max(0, at - 80), Math.min(oldTree.length(), at + 160)) + " after=" + newTree.substring(Math.max(0, at - 80), Math.min(newTree.length(), at + 160)));
    }
    if (!after.equals(format(options, after)))
      throw new IllegalStateException("Kotlin formatting is not idempotent: " + args[0]);
    Files.writeString(Path.of(args[1]), after);
    System.out.println(sha(oldTree));
  }
}
