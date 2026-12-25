import java.util.Properties

plugins {
    // AGP 9 compiles Kotlin itself: no separate kotlin-android plugin.
    id("com.android.application")
}

// The release key lives outside git. Without it, release builds are signed with the debug key.
val signing = Properties().apply {
    val f = rootProject.file("signing/signing.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "io.github.yellomush.ytremote"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.yellomush.ytremote"
        minSdk = 26
        targetSdk = 36
        versionCode = 2
        versionName = "1.3.0"
    }

    signingConfigs {
        if (signing.isNotEmpty()) create("release") {
            storeFile = rootProject.file("signing/release.jks")
            storePassword = signing.getProperty("password")
            keyAlias = "yt-remote"
            keyPassword = signing.getProperty("password")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }

    // The app's screens are the same page the server gives to browsers.
    sourceSets["main"].assets.directories.add("../../remote")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
