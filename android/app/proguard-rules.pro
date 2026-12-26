# SheShield ProGuard rules
-keepattributes Signature
-keepattributes *Annotation*
-keep class com.sheshield.app.data.model.** { *; }
-keep class com.sheshield.app.data.network.** { *; }

# Retrofit 2.9 suspend endpoints and generic Gson type tokens under R8 full mode.
-keepattributes InnerClasses,EnclosingMethod,Exceptions
-keep,allowoptimization,allowobfuscation interface retrofit2.Call
-keep,allowoptimization,allowobfuscation class retrofit2.Response
-keep,allowoptimization,allowobfuscation class kotlin.coroutines.Continuation
-keep,allowoptimization,allowobfuscation class com.google.gson.reflect.TypeToken
-keep,allowoptimization,allowobfuscation class * extends com.google.gson.reflect.TypeToken
