plugins {
    id("com.android.application") version "8.13.0" apply false
}
allprojects {
    layout.buildDirectory.set(rootProject.layout.projectDirectory.dir("../../.cache/prombee/android-build/${project.name}"))
}
