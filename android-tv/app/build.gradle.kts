// TwinDesk TV: pair (the TV shows the code), the computer's screen and sound, files both ways, and the
// computer's cursor and keyboard (an Accessibility service, as on phones). Plain Views, the system
// WebView for the picture and sound, OkHttp for the session (as the phone app): no Compose, no
// notifications, SMS, calls, Bluetooth, Deck or modules. Target: an APK under 3 MB.
plugins {
    id("com.android.application")
}

// The phone app's files this one is built from, copied in at build time (never edited here).
val phone = rootProject.file("../android/app/src/main")
val shared = layout.buildDirectory.dir("generated/phone").get().asFile
val sharePhone = tasks.register<Sync>("sharePhone") {
    into(shared)
    // Proto.kt: the wire protocol; PeerServer.kt: the phone's host for another phone, which a phone's
    // trackpad connects to here (Phones.kt); HybridTls.kt: the TLS groups PeerServer sets on its socket.
    from(phone.resolve("java/com/twindesk/android")) { include("Proto.kt", "PeerServer.kt", "HybridTls.kt"); into("kotlin/com/twindesk/android") }
    from(phone.resolve("assets/web")) {
        include("viewer.html", "viewer.js", "viewer.css", "audio.html", "audio.js")
        into("assets/web")
    }
}

val forkBuild = providers.fileContents(rootProject.layout.projectDirectory.file("../ios/ForkBuild.xcconfig"))
    .asText.map { config ->
        val assignments = Regex("(?m)^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$").findAll(config).toList()
        require(assignments.size == 1) { "Set one positive numeric build (1–9999) in ios/ForkBuild.xcconfig" }
        assignments.single().groupValues[1].toInt()
    }.get()

android {
    namespace = "com.twindesk.tv"
    compileSdk = 37
    defaultConfig {
        applicationId = "com.twindesk.tv"
        minSdk = 24 // Android TV 7.0 (older TVs: received files go straight into Downloads, Files.kt)
        targetSdk = 36
        versionCode = 100_000 + forkBuild // Monotonic above the previous TV code (30300).
        versionName = "3.3.4"
    }
    sourceSets {
        getByName("main") {
            kotlin.srcDir(shared.resolve("kotlin"))
            assets.srcDir(shared.resolve("assets"))
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Sideloaded from GitHub releases, as the phone app: this machine's debug key until a release key exists.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    lint {
        checkReleaseBuilds = false
    }
    buildFeatures {
        buildConfig = true
    }
    testOptions.unitTests.isIncludeAndroidResources = true
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    packaging {
        resources.excludes += listOf("META-INF/**", "kotlin/**", "okhttp3/**", "DebugProbesKt.bin")
    }
}

tasks.named("preBuild") { dependsOn(sharePhone) }
tasks.configureEach { if (name.startsWith("compile") || name.startsWith("merge") && name.endsWith("Assets")) dependsOn(sharePhone) }

tasks.withType<Test>().configureEach {
    // Keep one JVM on small CI runners and bound Robolectric memory on larger hosts.
    maxParallelForks = (Runtime.getRuntime().availableProcessors() / 4).coerceIn(1, 3)
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:5.5.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
}
