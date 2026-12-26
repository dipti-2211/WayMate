package com.sheshield.app.ui.screens

import android.content.Intent
import android.net.Uri
import android.widget.LinearLayout
import com.sheshield.app.R
import com.sheshield.app.ui.components.*
import com.sheshield.app.util.*

fun ScreenFragment.safetyRows(body:LinearLayout){
    val c=requireContext()
    body.addView(Ui.rowItem(c,getString(R.string.wm_silent),getString(R.string.wm_silent_note),R.drawable.ic_lock){
        val message=when{
            repo.demo()->getString(R.string.wm_demo_only)
            repo.contacts().isEmpty()->getString(R.string.wm_empty)
            else->getString(R.string.wm_quiet_message)
        }
        Ui.dialog(c).setTitle(getString(R.string.wm_silent)).setMessage(message+"\n\n"+getString(R.string.wm_quiet_updates))
            .setPositiveButton(getString(R.string.wm_quiet_request)){_,_->main.tripViewModel.silentSos()}
            .setNeutralButton(getString(R.string.wm_updates)){_,_->main.navigate(R.id.sosFragment)}
            .setNegativeButton(getString(R.string.wm_cancel),null).show()
            .getButton(android.content.DialogInterface.BUTTON_POSITIVE).isSoundEffectsEnabled=false
    }.apply{isSoundEffectsEnabled=false})
    body.addView(Ui.divider(c,64))
    body.addView(Ui.rowItem(c,getString(R.string.wm_fake),getString(R.string.wm_fake_note),R.drawable.ic_phone){
        PracticeCall.choose(c,viewLifecycleOwner)
    })
    body.addView(Ui.divider(c,64))
    body.addView(Ui.rowItem(c,getString(R.string.wm_help),getString(R.string.wm_help_kinds),R.drawable.ic_location){findHelp()})
}

fun ScreenFragment.findHelp(){
    val host=main
    val c=requireContext()
    val gps=LocationProvider(c)
    fun show(){
        if(view==null)return
        val body=Ui.col(c,20)
        val info=Ui.text(c,getString(R.string.wm_position),15,tint=R.color.on_surface_secondary)
        body.addView(info)
        val list=Ui.col(c)
        body.addView(list)
        body.addView(Ui.notice(c,getString(R.string.wm_directory),getString(R.string.wm_directory_info)))
        body.addView(Ui.space(c,12))
        body.addView(Ui.text(c,"© OpenStreetMap contributors · ODbL 1.0",12,tint=R.color.on_surface_secondary))
        val sheet=Ui.sheet(c,getString(R.string.wm_help),body)
        fun open(url:String){
            runCatching{startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url)))}.onFailure{Ui.error(c,getString(R.string.wm_no_app))}
        }
        runAction{
            val fix=try{gps.current()}catch(e:kotlinx.coroutines.CancellationException){throw e}catch(e:Exception){
                info.text=e.message
                return@runAction
            }
            if(!sheet.isShowing)return@runAction
            if(!TripMath.validFix(fix)||fix.accuracy<=0){info.text=getString(R.string.wm_precision);return@runAction}
            val results=HelpDirectory.nearest(fix)
            info.text=if(results.isEmpty())getString(R.string.wm_none_near) else getString(R.string.wm_gps,fix.accuracy.toInt())
            results.forEach{(place,meters)->
                val kind=when(place.kind){
                    HelpKind.HOSPITAL->getString(R.string.wm_hospital)
                    HelpKind.POLICE->getString(R.string.wm_police)
                    HelpKind.PUBLIC->getString(R.string.wm_public)
                }
                list.addView(Ui.card(c,Ui.rowItem(c,place.name,"$kind · $meters m",R.drawable.ic_location){
                    val destination=Uri.encode(place.name+", Kolkata, West Bengal, India")
                    Ui.dialog(c).setTitle(place.name).setMessage(getString(R.string.wm_verify_help))
                        .setPositiveButton(getString(R.string.wm_walk_dir)){_,_->open("https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=$destination")}
                        .setNeutralButton(getString(R.string.wm_official)){_,_->open(place.source)}
                        .setNegativeButton(getString(R.string.wm_close),null).show()
                }))
            }
        }
    }
    if(gps.permitted())show() else host.requestLocation{ok->if(view!=null){if(ok)show() else Ui.error(c,getString(R.string.wm_allow))}}
}
