import org.gradle.api.attributes.Bundling
import org.gradle.api.attributes.Category
import org.gradle.api.attributes.LibraryElements
import org.gradle.api.attributes.Usage
import org.gradle.api.attributes.java.TargetJvmEnvironment

plugins {
    `java-base`
    alias(libs.plugins.android.application) apply false
}

val detektCli =
    configurations.create("detektCli") {
        isCanBeConsumed = false
        isCanBeResolved = true
    }

val ktlintCli =
    configurations.create("ktlintCli") {
        isCanBeConsumed = false
        isCanBeResolved = true
    }

listOf(detektCli, ktlintCli).forEach { configuration ->
    configuration.attributes {
        attribute(Usage.USAGE_ATTRIBUTE, objects.named(Usage::class.java, Usage.JAVA_RUNTIME))
        attribute(Category.CATEGORY_ATTRIBUTE, objects.named(Category::class.java, Category.LIBRARY))
        attribute(
            LibraryElements.LIBRARY_ELEMENTS_ATTRIBUTE,
            objects.named(LibraryElements::class.java, LibraryElements.JAR),
        )
        attribute(
            Bundling.BUNDLING_ATTRIBUTE,
            objects.named(Bundling::class.java, Bundling.EXTERNAL),
        )
        attribute(
            TargetJvmEnvironment.TARGET_JVM_ENVIRONMENT_ATTRIBUTE,
            objects.named(TargetJvmEnvironment::class.java, TargetJvmEnvironment.STANDARD_JVM),
        )
    }
}

dependencies {
    add(detektCli.name, "io.gitlab.arturbosch.detekt:detekt-cli:${libs.versions.detekt.get()}")
    add(ktlintCli.name, "io.github.ktlint.core:ktlint-cli:${libs.versions.ktlint.get()}")
}

val androidProjectDirectory = layout.projectDirectory.asFile

tasks.register<JavaExec>("detekt") {
    group = "verification"
    description = "Analyze Android Kotlin sources and tests."
    classpath = detektCli
    mainClass.set("io.gitlab.arturbosch.detekt.cli.Main")
    workingDir(androidProjectDirectory)
    args("--input", "app/src")
}

tasks.register<JavaExec>("ktlintCheck") {
    group = "verification"
    description = "Check Android Kotlin source and build script formatting."
    classpath = ktlintCli
    mainClass.set("io.github.ktlint.core.Main")
    workingDir(androidProjectDirectory)
    args("app/src/**/*.kt", "*.gradle.kts", "app/*.gradle.kts")
}

tasks.register<JavaExec>("ktlintFormat") {
    group = "formatting"
    description = "Format Android Kotlin sources and build scripts."
    classpath = ktlintCli
    mainClass.set("io.github.ktlint.core.Main")
    workingDir(androidProjectDirectory)
    args("--format", "app/src/**/*.kt", "*.gradle.kts", "app/*.gradle.kts")
}
