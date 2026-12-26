package com.sheshield.app.ui.components

import android.app.Dialog
import android.content.Context
import android.media.*
import android.os.*
import android.view.*
import android.widget.*
import androidx.lifecycle.*
import com.sheshield.app.R

/** An in-app simulation. No dialler, microphone, call history or lock-screen overlay. */
object PracticeCall {
    fun choose(c:Context,owner:LifecycleOwner){
        val form=Ui.col(c,20)
        val name=Ui.input(c,c.getString(R.string.wm_caller),c.getString(R.string.wm_home))
        form.addView(name.first)
        form.addView(Ui.text(c,c.getString(R.string.wm_stay),14,tint=R.color.on_surface_secondary))
        val sound=Ui.toggle(c,c.getString(R.string.wm_ringtone),c.getString(R.string.wm_ring_volume),true){}
        form.addView(sound.first)
        Ui.dialog(c).setTitle(c.getString(R.string.wm_fake)).setView(Ui.scroll(c,form))
            .setPositiveButton(c.getString(R.string.wm_ring)){_,_->show(c,owner,name.second.text.toString().trim().take(40).ifBlank{c.getString(R.string.wm_home)},sound.second.isChecked)}
            .setNegativeButton(c.getString(R.string.wm_cancel),null).show()
    }
    private fun show(c:Context,owner:LifecycleOwner,name:String,sound:Boolean){
        if(!owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))return
        val dialog=Dialog(c,android.R.style.Theme_Material_NoActionBar)
        val body=Ui.col(c,28)
        body.gravity=Gravity.CENTER
        body.setBackgroundColor(Ui.color(c,R.color.background))
        body.addView(Ui.symbol(c,R.drawable.ic_phone,size=72))
        body.addView(Ui.space(c,28))
        body.addView(Ui.title(c,name,36).apply{gravity=Gravity.CENTER})
        body.addView(Ui.space(c,12))
        val label=Ui.text(c,c.getString(R.string.wm_incoming),18,tint=R.color.on_surface_secondary).apply{gravity=Gravity.CENTER}
        body.addView(label)
        body.addView(Ui.space(c,48))
        val handler=Handler(Looper.getMainLooper())
        val ring=if(sound)runCatching{RingtoneManager.getRingtone(c,RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))}.getOrNull() else null
        fun stop(){handler.removeCallbacksAndMessages(null);runCatching{ring?.stop()}}
        val end=Ui.button(c,c.getString(R.string.wm_decline),danger=true){dialog.dismiss()}
        val answer=Ui.button(c,c.getString(R.string.wm_answer)){}
        answer.setOnClickListener{
            stop()
            answer.visibility=View.GONE
            end.text=c.getString(R.string.wm_hang_up)
            val start=SystemClock.elapsedRealtime()
            handler.post(object:Runnable{
                override fun run(){
                    val sec=(SystemClock.elapsedRealtime()-start)/1000
                    label.text="%02d:%02d".format(sec/60,sec%60)
                    handler.postDelayed(this,1000)
                }
            })
        }
        body.addView(answer)
        body.addView(end)
        dialog.setContentView(Ui.scroll(c,body).apply{isFillViewport=true})
        val observer=object:DefaultLifecycleObserver{
            override fun onPause(owner:LifecycleOwner){stop();dialog.dismiss()}
        }
        dialog.setOnDismissListener{stop();owner.lifecycle.removeObserver(observer)}
        owner.lifecycle.addObserver(observer)
        dialog.show()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        runCatching{ring?.play()}
        handler.postDelayed({dialog.dismiss()},30000)
    }
}
