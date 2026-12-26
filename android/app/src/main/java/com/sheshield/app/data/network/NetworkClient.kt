package com.sheshield.app.data.network

import android.content.Context
import com.google.gson.Gson
import com.sheshield.app.BuildConfig
import okhttp3.OkHttpClient
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.HttpException
import java.util.concurrent.TimeUnit

object NetworkClient {
    private val rotationLock=Any()
    private val refreshClient=OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(10,TimeUnit.SECONDS).build()
    fun create(context: Context): WaymateApi {
        val prefs=context.getSharedPreferences("sheshield_prefs",Context.MODE_PRIVATE)
        val origin=ServiceCredentials.origin(prefs)
        check(BuildConfig.DEBUG || origin==BuildConfig.BACKEND_BASE_URL.trimEnd('/')){"Use the configured Waymate service."}
        val base=(origin+"/").toHttpUrlOrNull()
        check(base!=null && base.isHttps && base.encodedPath=="/" && base.username.isEmpty() &&
            base.password.isEmpty() && base.query==null && base.fragment==null){"Set the public HTTPS address in Settings → Service connection."}
        val client=OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).connectTimeout(10,TimeUnit.SECONDS).readTimeout(25,TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val url=chain.request().url
                if(!url.isHttps || url.host!=base.host || url.port!=base.port)
                    throw java.io.IOException("Unexpected service origin")
                val token=try{ServiceCredentials.token(prefs,origin)}
                    catch(e:Exception){throw java.io.IOException("Service credential unavailable",e)}
                val req=chain.request().newBuilder().header("User-Agent","Waymate/2.1")
                val anonymous = url.encodedPath in setOf("/v1/sessions", "/v1/registration", "/ready", "/v1/recovery/prepare", "/v1/recovery/confirm")
                if(token!=null && !anonymous)req.header("Authorization","Bearer $token")
                // Two bounded provider attempts can take 30 seconds. Only route calculations
                // need this allowance; contact alerts and other commands keep their normal timeout.
                val path=chain.request().url.encodedPath
                val routing=path=="/v1/plans"||path.endsWith("/reroute")
                val connection=if(routing)chain.withReadTimeout(40,TimeUnit.SECONDS)else chain
                val installation=prefs.getString("installation_id",null)
                val first=connection.proceed(req.build())
                if(first.code!=401 || token==null || anonymous || installation==null) return@addInterceptor first
                val next=try {
                    synchronized(rotationLock){
                        if(installation!=prefs.getString("installation_id",null))return@synchronized null
                        val current=ServiceCredentials.token(prefs,origin)
                        if(current!=token)return@synchronized current
                        val rotation=ServiceCredentials.refreshToken(prefs,origin)?:return@synchronized null
                        val body=Gson().toJson(mapOf("refresh_token" to rotation)).toRequestBody("application/json".toMediaType())
                        val request=okhttp3.Request.Builder().url(base.resolve("v1/sessions/refresh")!!).post(body).build()
                        refreshClient.newCall(request).execute().use { reply->
                            if(!reply.isSuccessful)return@use null
                            val data=Gson().fromJson(reply.body!!.string(),com.sheshield.app.data.model.SessionResponse::class.java)
                            ServiceCredentials.rotate(prefs,origin,token,data)
                            data.token
                        }
                    }
                }catch(e:Exception){null}
                if(next==null)return@addInterceptor first
                first.close()
                connection.proceed(req.header("Authorization","Bearer $next").build())
            }.build()
        return Retrofit.Builder().baseUrl(base).client(client).addConverterFactory(GsonConverterFactory.create()).build().create(WaymateApi::class.java)
    }
    fun message(e: Throwable): String = when(e) {
        is HttpException -> runCatching { Gson().fromJson(e.response()?.errorBody()?.string(),com.google.gson.JsonObject::class.java).get("message").asString }.getOrDefault(if(e.code()==530)"The API tunnel is offline. Check the saved API URL in Settings → Service connection." else "The server returned ${e.code()}. Please retry.")
        is java.net.UnknownHostException -> "The API address could not be found. Check Settings → Service connection; temporary tunnel addresses can expire."
        is java.net.ConnectException -> "The Waymate API is unreachable. Check that the API server and public connection are running."
        is java.net.SocketTimeoutException -> "The API connection timed out. Try again, then check readiness in Settings."
        is java.io.IOException -> "The API connection is unavailable. Check readiness in Settings → Service connection."
        else -> if(e is IllegalStateException && e.message?.startsWith("Service credential")==true)e.message!! else "Something went wrong. Please retry."
    }
}
