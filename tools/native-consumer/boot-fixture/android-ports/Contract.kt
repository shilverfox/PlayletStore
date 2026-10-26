package org.example.nativebootconsumer
import java.nio.file.Files
fun main() {
  val temp=Files.createTempDirectory("foundation-boot-policy-port-")
  val base=temp.resolve("no_backup");Files.createDirectory(base)
  fun blocked(work:()->Unit){var failed=false;try{work()}catch(_:Exception){failed=true};check(failed)}
  try {
    FoundationFreshBootPolicy.checkFilesystem(base.toFile())
    FoundationFreshBootPolicy.checkAliasNames(emptySequence())
    FoundationFreshBootPolicy.checkAliasNames(sequenceOf("foundation.native.boot.hmac.v1"))
    for(alias in listOf("foundation.session.v2.aes.org.example.nativebootconsumer","foundation.session.candidate.hmac.v1.fake","foundation.commit.session.fake","unknown"))
      blocked{FoundationFreshBootPolicy.checkAliasNames(sequenceOf(alias))}
    blocked{FoundationFreshBootPolicy.checkAliasNames(sequenceOf("foundation.native.boot.hmac.v1","foundation.native.boot.hmac.v1"))}
    for(name in listOf("foundation-session-v2","foundation-session-candidate-key-v1")) {
      val child=base.resolve(name)
      Files.createDirectory(child);blocked{FoundationFreshBootPolicy.checkFilesystem(base.toFile())};Files.delete(child)
      Files.writeString(child,"retained");blocked{FoundationFreshBootPolicy.checkFilesystem(base.toFile())};check(Files.readString(child)=="retained");Files.delete(child)
      Files.createSymbolicLink(child,temp.resolve("missing"));blocked{FoundationFreshBootPolicy.checkFilesystem(base.toFile())};check(Files.isSymbolicLink(child));Files.delete(child)
    }
    val unknown=base.resolve("foundation-session-future-version");Files.createDirectory(unknown);blocked{FoundationFreshBootPolicy.checkFilesystem(base.toFile())};Files.delete(unknown)
    Files.createDirectory(base.resolve("unrelated-cache"));FoundationFreshBootPolicy.checkFilesystem(base.toFile())
    Files.createDirectory(base.resolve("foundation-session-v2"));blocked{FoundationFreshBootPolicy.checkFilesystem(base.toFile())}
    println("PASS actual Kotlin fresh-policy/source with controlled Android FD/errno ports; real host filesystem NOFOLLOW and alias-validation branches; no Android OS/KeyStore claim")
  } finally {temp.toFile().deleteRecursively()}
}
