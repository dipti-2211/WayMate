package com.sheshield.app.ui.screens

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.widget.*
import androidx.lifecycle.lifecycleScope
import com.sheshield.app.R
import com.sheshield.app.BuildConfig
import com.sheshield.app.data.model.*
import com.sheshield.app.ui.components.Ui
import com.sheshield.app.util.*
import kotlinx.coroutines.*

class SosFragment:ScreenFragment(){
    private lateinit var details:LinearLayout
    private lateinit var stateText:TextView
    private var incident:SosIncident?=null
    private var loop:Job?=null
    private var lastRendered=""
    override fun onCreateView(inflater:LayoutInflater,container:ViewGroup?,state:Bundle?):View{
        val c=requireContext();val root=Ui.col(c);root.addView(Ui.col(c,20).apply{addView(Ui.header(c,getString(R.string.wm_emergency),back={main.nav.popBackStack()}))});val body=Ui.col(c,20)
        val footer=Ui.col(c,12)
        stateText=Ui.text(c,getString(R.string.wm_sos_request),28,true,R.color.risk_high);body.addView(stateText);body.addView(Ui.space(c,12));body.addView(Ui.text(c,"Follow your contact updates below. You can call emergency services at any time.",16,tint=R.color.on_surface_secondary));body.addView(Ui.space(c,20))
        body.addView(Ui.rowItem(c,getString(R.string.wm_help),getString(R.string.wm_help_kinds),R.drawable.ic_location){findHelp()})
        details=Ui.col(c);body.addView(details)
        footer.addView(Ui.button(c,getString(R.string.wm_emergency_call),danger=true){startActivity(Intent(Intent.ACTION_DIAL,Uri.parse("tel:112")))})
        body.addView(Ui.section(c,"Other ways to reach your circle"));body.addView(Ui.button(c,getString(R.string.wm_open_text),true){val i=incident?:return@button;if(i.contacts.isEmpty()){Ui.error(c,"Add a trusted contact in Circle first.");return@button};if(i.mode=="REHEARSAL"){Ui.error(c,"Rehearsal sends no real messages. Switch modes for device texting.");return@button}
            val loc=i.location;val text="Waymate SOS: I may need help."+(loc?.let{" Last known location: https://www.google.com/maps/place/${it.latitude},${it.longitude}"}?:" Location unavailable.")
            runCatching{startActivity(Intent(Intent.ACTION_SENDTO,Uri.parse("smsto:"+i.contacts.joinToString(";"){it.phone})).putExtra("sms_body",text))}.onFailure{Ui.error(c,"No SMS app is available on this device.")}
        })
        if(BuildConfig.DEBUG)body.addView(Ui.button(c,getString(R.string.wm_sim),true){val i=incident?:return@button
            if(i.mode=="REHEARSAL"){Ui.error(c,"Practice sends no real texts.");return@button}
            if(i.contacts.isEmpty()){Ui.error(c,"Add trusted contacts in Circle first.");return@button}
            if(i.sosChannel!="device"||i.cancelled){Ui.error(c,"Use the messaging app to send a manual text.");return@button}
            if(!repo.prefs.getBoolean("device_sms",false)){Ui.error(c,"Enable automatic device SMS in Settings and grant SMS permission to send through your SIM.");return@button}
            Ui.confirm(c,"Send through your SIM?","Send one SOS text to each current trusted contact without a previous attempt. Carrier charges may apply.","Send SMS"){
                val phones=SimSosPolicy.recipients(BuildConfig.BUILD_TYPE,true,i.mode,i.cancelled,i.status,
                    i.contacts.map{it.phone},repo.contacts().map{it.phone})
                SmsHelper.sendSosMessages(c,phones,i.id);lastRendered="";render(i)
            }
        })
        footer.addView(Ui.button(c,getString(R.string.wm_cancel_future),true){val id=incident?.id?:return@button;Ui.confirm(c,getString(R.string.wm_cancel_q),getString(R.string.wm_stop_alerts),getString(R.string.wm_cancel_alert)){runAction{repo.cancelSos(id);main.navigate(R.id.homeFragment)}}})
        root.addView(Ui.scroll(c,body),LinearLayout.LayoutParams(-1,0,1f));root.addView(footer);return root
    }
    override fun onViewCreated(view:View,state:Bundle?){super.onViewCreated(view,state)
        loop=viewLifecycleOwner.lifecycleScope.launch{
            val first=repo.prefs.getString("latest_sos",null)
            if(first==null){Ui.error(requireContext(),"No alert is active. Use SOS to request help.");main.navigate(R.id.homeFragment);return@launch}
            launch(Dispatchers.IO){repo.sync()}
            while(isActive){
                val key=repo.prefs.getString("latest_sos",null)
                if(key!=null){repo.incident(key,false)?.let{incident=it;render(it)};val data=withTimeoutOrNull(4000){withContext(Dispatchers.IO){repo.incident(key)}};if(data!=null){incident=data;render(data)}}
                delay(1000)
            }
        }
    }
    private fun render(i:SosIncident){
        val c=requireContext();stateText.text=when(i.status){"ACKNOWLEDGED"->getString(R.string.wm_ack);"CANCELLED"->getString(R.string.wm_cancelled);"PENDING"->getString(R.string.wm_offline);"EXPIRED"->"Remote alert expired";"FAILED"->"Remote request failed";"UNAVAILABLE"->if(i.smsAttempts.orEmpty().any{it.status !in listOf("UNAVAILABLE","FAILED","CANCELLED","UNDELIVERED")})getString(R.string.wm_sent_request) else getString(R.string.wm_no_cloud);"EXHAUSTED"->"No call acknowledged yet";"NO_CONTACTS"->getString(R.string.wm_empty_circle);else->getString(R.string.wm_sos_active)}
        stateText.setTextColor(Ui.color(c,when(i.status){"ACKNOWLEDGED"->R.color.risk_low;"CANCELLED"->R.color.on_surface;"PENDING"->R.color.risk_medium;else->R.color.risk_high}))
        val key=repo.gson.toJson(i)+SmsHelper.statuses(c,i.id,i.contacts.map{it.phone}).joinToString();if(key==lastRendered)return;lastRendered=key;details.removeAllViews()
        if(i.mode=="REHEARSAL")details.addView(Ui.badge(c,"REHEARSAL · NO REAL CALLS OR TEXTS"))
        val channels=Ui.col(c,16);channels.addView(Ui.text(c,getString(R.string.wm_updates),18,true))
        if(i.mode=="REHEARSAL")channels.addView(Ui.text(c,"Calls below are simulated. No cloud SMS is sent.",14))
        else {
            i.attempts.forEach{channels.addView(Ui.text(c,"Call · ${it.contact.name}: ${it.status.lowercase().replace('_',' ')}",14));it.unavailableReason?.let{reason->channels.addView(Ui.text(c,reason,13,tint=R.color.risk_medium))}}
            i.smsAttempts.orEmpty().forEach{channels.addView(Ui.text(c,"SMS · ${it.contact.name}: ${it.status.lowercase().replace('_',' ')}",14));it.unavailableReason?.let{reason->channels.addView(Ui.text(c,reason,13,tint=R.color.risk_medium))}}
            val attempted=i.attempts.map{it.contact.phone}.toSet()
            val manual=i.sosChannel=="device"||i.sosChannel=="sms"
            val callState=if(manual)"manual only" else "waiting their turn"
            if(i.status!="ACKNOWLEDGED"&&!i.cancelled)i.contacts.filter{it.phone !in attempted}.forEach{channels.addView(Ui.text(c,"Call · ${it.name}: $callState",14))}
            if(i.sosChannel=="device"){
                val note=if(SimSosPolicy.supported(BuildConfig.BUILD_TYPE))"Check Device SMS below. If no message was sent, open your messaging app." else "Open your messaging app and tap Send to text your circle."
                channels.addView(Ui.text(c,note,14,tint=R.color.risk_medium))
            }else if(i.attempts.isEmpty()&&i.smsAttempts.orEmpty().isEmpty())channels.addView(Ui.text(c,"Waiting for server confirmation. Cloud delivery is unconfirmed.",14))
            channels.addView(Ui.text(c,if(manual)"A delivery receipt cannot confirm that someone read your message." else "Delivered SMS is not an acknowledgement. A contact can press 1 during a cloud call to acknowledge.",13,tint=R.color.on_surface_secondary))
        }
        details.addView(Ui.card(c,channels))
        val loc=Ui.col(c,20);loc.addView(Ui.text(c,getString(R.string.wm_recorded),18,true));loc.addView(Ui.space(c,8));loc.addView(Ui.text(c,i.location?.let{"${"%.5f".format(it.latitude)}, ${"%.5f".format(it.longitude)}\nRecorded ${java.text.DateFormat.getTimeInstance().format(java.util.Date(it.timestampMs))}"}?:"Location unavailable. Your alert can still be sent.",15,tint=R.color.on_surface_secondary));details.addView(Ui.card(c,loc))
        val timeline=Ui.col(c);i.timeline.forEachIndexed{index,event->if(index>0)timeline.addView(Ui.divider(c,64));timeline.addView(Ui.rowItem(c,event.message,java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(event.atMs)),R.drawable.ic_clock))};details.addView(Ui.card(c,timeline))
        if(SimSosPolicy.supported(BuildConfig.BUILD_TYPE) && i.mode=="LIVE"){details.addView(Ui.text(c,"Device SMS",18,true));SmsHelper.statuses(c,i.id,i.contacts.map{it.phone}).forEach{details.addView(Ui.text(c,it,14,tint=R.color.on_surface_secondary))}}
        if(i.mode=="LIVE")i.contacts.forEach{contact->
            details.addView(Ui.button(c,"Call "+contact.name,true){
                runCatching{startActivity(Intent(Intent.ACTION_DIAL,Uri.fromParts("tel",contact.phone,null)))}
                    .onFailure{Ui.error(c,"No phone app is available.")}
            })
        }
        if(i.contacts.isEmpty())details.addView(Ui.button(c,"Add trusted contacts",true){main.navigate(R.id.contactsFragment)})
    }
    override fun onDestroyView(){loop?.cancel();lastRendered="";super.onDestroyView()}
}
