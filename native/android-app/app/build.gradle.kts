plugins {
    id("com.android.application")
}

val configuredStartUrl = providers.gradleProperty("daapStartUrl")
    .orElse(providers.environmentVariable("DAAP_START_URL"))
    .orElse("https://daap.invalid/")
    .get()

val escapedStartUrl = configuredStartUrl
    .replace("\\", "\\\\")
    .replace("\"", "\\\"")

val daapOriginalLogoRes = layout.buildDirectory.dir("generated/daapOriginalLogoRes")
val copyDaapOriginalLogo = tasks.register<Copy>("copyDaapOriginalLogo") {
    from(rootProject.file("../../public/daap-logo.png"))
    into(daapOriginalLogoRes.map { it.dir("mipmap-xxxhdpi") })
    rename { "daap_original_logo.png" }
}

android {
    namespace = "ir.daap.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "ir.daap.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"

        buildConfigField("String", "DAAP_START_URL", "\"$escapedStartUrl\"")
    }

    sourceSets.getByName("main").res.srcDir(daapOriginalLogoRes.get().asFile)

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/AL2.0",
                "META-INF/LGPL2.1",
            )
        }
    }
}

tasks.named("preBuild").configure {
    dependsOn(copyDaapOriginalLogo)
}

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("com.google.mlkit:digital-ink-recognition:19.0.0")
}
