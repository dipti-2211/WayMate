package com.sheshield.app.ui.screens

import android.os.Bundle
import android.view.*
import android.widget.LinearLayout
import com.sheshield.app.R
import com.sheshield.app.ui.components.Ui

class HistoryFragment:ScreenFragment(){
    private lateinit var list:LinearLayout
    override fun onCreateView(inflater:LayoutInflater,container:ViewGroup?,state:Bundle?):View{val c=requireContext();val body=page(getString(R.string.wm_activity),false);body.addView(Ui.text(c,getString(R.string.wm_activity_note),16,tint=R.color.on_surface_secondary));body.addView(Ui.space(c,24));list=Ui.col(c);body.addView(list);return Ui.scroll(c,body)}
    override fun onViewCreated(view:View,state:Bundle?){super.onViewCreated(view,state);main.tripViewModel.history.observe(viewLifecycleOwner){trips->val c=requireContext();list.removeAllViews()
        if(trips.isEmpty())list.addView(Ui.card(c,Ui.col(c,24).apply{addView(Ui.title(c,getString(R.string.wm_first_walk),22));addView(Ui.text(c,getString(R.string.wm_history_info),15,tint=R.color.on_surface_secondary))}))
        trips.forEach{trip->val body=Ui.col(c,20);body.addView(Ui.badge(c,if(trip.isRehearsal)getString(R.string.wm_practice) else trip.state.name.lowercase().replace('_',' ').replaceFirstChar{it.uppercase()}));body.addView(Ui.space(c,12));body.addView(Ui.text(c,trip.destinationLabel.substringBefore(','),18,true));body.addView(Ui.text(c,java.text.DateFormat.getDateTimeInstance().format(java.util.Date(trip.startedAtMs)),14,tint=R.color.on_surface_secondary));if(trip.isEnded){body.addView(Ui.text(c,getString(R.string.wm_finished_note,((trip.endedAtMs-trip.startedAtMs)/60000).coerceAtLeast(1)),14));if(repo.prefs.contains(repo.arrivalKey(trip)))body.addView(Ui.button(c,getString(R.string.wm_arrival_status),true){
            runAction{
                val states=repo.arrivalStatus(trip)
                Ui.info(c,getString(R.string.wm_arrival_status),states.joinToString("\n").ifBlank{"No messages queued. The confirmation may have expired."})
            }
        })
        body.addView(Ui.button(c,getString(R.string.wm_delete_trip),true){Ui.confirm(c,getString(R.string.wm_delete_q),getString(R.string.wm_confirmation),getString(R.string.wm_delete)){runAction{repo.deleteTrip(trip)}}})}else body.addView(Ui.button(c,getString(R.string.wm_resume)){main.navigate(R.id.activeTripFragment)});list.addView(Ui.card(c,body))}
    }}
}
