plugins {
    alias(libs.plugins.android.application)
}

val deploymentTrustResources = providers.gradleProperty("careqflowTrustResources").orNull
val android11Testing = providers.gradleProperty("careqflowAndroid11Testing").orNull ?: "false"
require(android11Testing in setOf("true", "false")) {
    "careqflowAndroid11Testing must be true or false."
}

android {
    if (deploymentTrustResources != null) {
        val trustDirectory = file(deploymentTrustResources)
        require(trustDirectory.isDirectory) { "CareQFlow trust resource directory does not exist." }
        require(trustDirectory.resolve("xml/network_security_config.xml").isFile) {
            "CareQFlow network security configuration is missing."
        }
        require(trustDirectory.resolve("raw/careqflow_deployment_ca.der").isFile) {
            "CareQFlow deployment CA certificate is missing."
        }
        require(trustDirectory.resolve("values/trust_policy.xml").isFile) {
            "CareQFlow deployment trust policy identifier is missing."
        }
        sourceSets.getByName("debug").res.srcDir(trustDirectory)
        sourceSets.getByName("release").res.srcDir(trustDirectory)
    }

    namespace = "com.blessedcow.careqflow"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "com.blessedcow.careqflow"
        minSdk = if (android11Testing == "true") 30 else 33
        targetSdk = 37
        versionCode = 705
        versionName = if (android11Testing == "true") "0.7.5-android11-test" else "0.7.5"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            optimization {
                enable = false
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
}

tasks.withType<org.gradle.api.tasks.testing.Test>().configureEach {
    maxParallelForks =
        (Runtime.getRuntime().availableProcessors() / 2)
            .coerceIn(1, 4)
}

dependencies {
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.androidx.core.ktx)
    implementation(libs.material)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
}
