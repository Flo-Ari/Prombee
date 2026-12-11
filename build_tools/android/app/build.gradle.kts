plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}
val repo = rootProject.projectDir.resolve("../..").canonicalFile
val appVersion = Regex("__version__ = \"([^\"]+)\"").find(repo.resolve("backend/prombee/__init__.py").readText())!!.groupValues[1]
val appBuild = Regex("__build__ = (\\d+)").find(repo.resolve("backend/prombee/__init__.py").readText())!!.groupValues[1].toInt()
require(appBuild in 1..99) { "Build revision must fit the Android versionCode revision slot" }
android {
    namespace = "io.prombee.android"
    compileSdk = 36
    defaultConfig {
        applicationId = "io.prombee.android"
        minSdk = 26
        targetSdk = 36
        versionName = appVersion
        versionCode = appVersion.split('.').map(String::toInt).let { (it[0]*1000000 + it[1]*1000 + it[2])*100 + appBuild }
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
    }
    sourceSets["main"].java.srcDir(repo.resolve("backend/prombee/adapters/android/native"))
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/prombee-assets"))
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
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
chaquopy {
    defaultConfig { version = "3.14" }
    sourceSets { getByName("main") { srcDir(repo.resolve("backend")) } }
}
dependencies { implementation("androidx.core:core-ktx:1.17.0") }
val prepareAssets by tasks.registering(Sync::class) {
    from(repo.resolve("frontend/dist")) { into("frontend/dist"); exclude("mascot.html", "bee-*.png") }
    from(repo.resolve("backend/prombee/resources")) { into("backend/prombee/resources") }
    into(layout.buildDirectory.dir("generated/prombee-assets"))
    doFirst { check(repo.resolve("frontend/dist/index.html").exists()) { "Run npm --prefix frontend run build first" } }
}
tasks.named("preBuild").configure { dependsOn(prepareAssets) }
