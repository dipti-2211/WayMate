package com.sheshield.app.util

import android.Manifest
import com.sheshield.app.BuildConfig
import android.app.Activity
import android.app.PendingIntent
import android.content.*
import android.content.pm.PackageManager
import android.telephony.SmsManager
import androidx.core.content.ContextCompat

object SmsHelper {
    private fun key(incident:String,phone:String):String {
        val digest=java.security.MessageDigest.getInstance("SHA-256").digest("$incident:$phone".toByteArray())
        return "sms:$incident:"+android.util.Base64.encodeToString(digest,android.util.Base64.NO_WRAP)
    }
    fun statuses(context:Context,incident:String,phones:List<String>):List<String>{
        val prefs=context.getSharedPreferences("sms_status",Context.MODE_PRIVATE)
        val source=context.getSharedPreferences("sheshield_prefs",Context.MODE_PRIVATE).getString("sms_incident:$incident",incident)?:incident
        return phones.map { phone ->
            val previous=prefs.getString("sms:$source:$phone","Not requested")
            "•••• ${phone.takeLast(4)} · ${prefs.getString(key(source,phone),previous)}"
        }
    }
    @Synchronized
    fun sendSosMessages(context:Context,phones:List<String>,incident:String,arrival:Boolean=false){
        val prefs=context.getSharedPreferences("sms_status",Context.MODE_PRIVATE)
        val settings=context.getSharedPreferences("sheshield_prefs",Context.MODE_PRIVATE)
        if(!SimSosPolicy.supported(BuildConfig.BUILD_TYPE) || (arrival && !BuildConfig.DEBUG) ||
            !settings.getBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),false))return
        val source=settings.getString("sms_incident:$incident",incident)?:incident
        val allowed=ContextCompat.checkSelfPermission(context,Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED
        val subscription=runCatching { android.telephony.SubscriptionManager.getDefaultSmsSubscriptionId() }
            .getOrNull()?.takeIf { it>=0 && it!=Int.MAX_VALUE }
        @Suppress("DEPRECATION")
        val manager=runCatching{
            if(subscription==null)null
            else if(android.os.Build.VERSION.SDK_INT>=31)context.getSystemService(SmsManager::class.java)?.createForSubscriptionId(subscription)
            else SmsManager.getSmsManagerForSubscriptionId(subscription)
        }.getOrNull()
        // Keep automatic texts generic and within one segment. Location is a
        // separate, user-confirmed composer action, never part of a SIM retry.
        val message=if(arrival)"Waymate: I arrived safely and finished my journey." else SimSosPolicy.message
        for(phone in phones.distinct()){
            val statusKey=key(source,phone)
            if(prefs.contains(statusKey)||prefs.contains("sms:$source:$phone"))continue
            if(!allowed||manager==null){
                prefs.edit().putString(statusKey,when {
                    !allowed -> "Permission unavailable"
                    subscription==null -> "Choose a default SMS SIM"
                    else -> "SMS service unavailable"
                }).apply()
                continue
            }
            try{
                val parts=manager.divideMessage(message)
                if(parts.size!=1){
                    prefs.edit().putString(statusKey,"Not sent · message too long").apply()
                    continue
                }
                fun callbacks(delivery:Boolean)=ArrayList(parts.indices.map{index->
                    PendingIntent.getBroadcast(context,(statusKey+index+delivery).hashCode(),Intent(context,SmsStatusReceiver::class.java)
                        .setData(android.net.Uri.Builder().scheme("waymate-sms").authority("status").appendPath(statusKey).appendPath(index.toString()).build())
                        .setAction(if(delivery)"DELIVERED" else "SENT").putExtra("key",statusKey).putExtra("part",index).putExtra("count",parts.size),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                })
                if(!prefs.edit().putString(statusKey,"Requesting · unconfirmed").commit()){
                    prefs.edit().putString(statusKey,"Not sent · storage unavailable").apply()
                    continue
                }
                manager.sendMultipartTextMessage(phone,null,parts,callbacks(false),if(BuildConfig.DEBUG)callbacks(true) else null)
            }catch(e:Exception){prefs.edit().putString(statusKey,"Send failed").apply()}
        }
    }
}
class SmsStatusReceiver:BroadcastReceiver(){
    override fun onReceive(context:Context,intent:Intent){
        val key=intent.getStringExtra("key")?:return
        val prefs=context.getSharedPreferences("sms_status",Context.MODE_PRIVATE)
        if(!prefs.contains(key))return
        if(prefs.getString(key,null) in listOf("Delivered","Send failed"))return
        if(resultCode!=Activity.RESULT_OK){prefs.edit().putString(key,"Send failed").apply();return}
        val suffix=if(intent.action=="DELIVERED")"delivery" else "sent"
        val part=intent.getIntExtra("part",0);val count=intent.getIntExtra("count",1)
        prefs.edit().putBoolean("$key:$suffix:$part",true).apply()
        if((0 until count).all{prefs.getBoolean("$key:$suffix:$it",false)})prefs.edit().putString(key,if(suffix=="delivery")"Delivered" else "Sent · delivery unconfirmed").apply()
    }
}
