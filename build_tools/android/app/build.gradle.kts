plugins {
    id("com.android.application")
}

val repo = rootProject.projectDir.resolve("../..").canonicalFile
val appVersion = providers.gradleProperty("prombeeVersion").get()
val appBuild = providers.gradleProperty("prombeeBuild").get().toInt()
val abis = listOf("arm64-v8a", "x86_64")
val jni = layout.buildDirectory.dir("generated/prombee-jni")
val buildRust by tasks.registering(Exec::class) {
    workingDir(repo)
    // Cargo tracks the workspace and all path dependencies itself.
    doFirst { delete(jni) }
    commandLine("cargo", "ndk", "-t", abis[0], "-t", abis[1], "-P", "26",
        "-o", jni.get().asFile, "build", "--release", "-p", "prombee", "--lib")
    environment = environment.filterKeys { !it.startsWith("PROMBEE_ANDROID_") && it != "ANDROID_KEYSTORE_B64" }
}
tasks.named("preBuild").configure { dependsOn(buildRust) }

require(appBuild in 1..99) { "Build revision must fit the Android versionCode revision slot" }
android {
    namespace = "io.prombee.android"
    compileSdk = 36
    buildToolsVersion = "36.1.0"
    defaultConfig {
        applicationId = "io.prombee.android"
        minSdk = 26
        targetSdk = 36
        versionName = appVersion
        versionCode = appVersion.split('.').map(String::toInt).let { (it[0]*1000000 + it[1]*1000 + it[2])*100 + appBuild }
        ndk { abiFilters += abis }
    }
    sourceSets["main"].jniLibs.srcDir(jni)
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            // Signing is supplied by the release owner; never use a debug key for release.
            if (System.getenv("PROMBEE_ANDROID_KEYSTORE") != null) {
                signingConfig = signingConfigs.create("releaseKey") {
                    storeFile = file(System.getenv("PROMBEE_ANDROID_KEYSTORE"))
                    storePassword = System.getenv("PROMBEE_ANDROID_STORE_PASSWORD")
                    keyAlias = System.getenv("PROMBEE_ANDROID_KEY_ALIAS")
                    keyPassword = System.getenv("PROMBEE_ANDROID_KEY_PASSWORD")
                }
            }
        }
    }
}
dependencies { implementation("androidx.core:core:1.17.0") }
