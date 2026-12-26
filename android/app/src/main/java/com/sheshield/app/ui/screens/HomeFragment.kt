package com.sheshield.app.ui.screens

import android.os.Bundle
import android.view.*
import android.widget.*
import com.sheshield.app.R
import com.sheshield.app.ui.components.*

class HomeFragment:ScreenFragment(){
    private var resumeCard:View?=null
    override fun onCreateView(inflater:LayoutInflater,container:ViewGroup?,state:Bundle?):View{
        val c=requireContext();val body=Ui.col(c,22)
        body.addView(Ui.row(c).apply{
            addView(ImageView(c).apply{setImageResource(R.drawable.ic_launcher);layoutParams=LinearLayout.LayoutParams(Ui.dp(c,38),Ui.dp(c,38));importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO})
            addView(Ui.text(c,"Waymate",22,true).apply{layoutParams=LinearLayout.LayoutParams(0,-2,1f);setPadding(Ui.dp(c,10),0,0,0);letterSpacing=-.025f})
            addView(Ui.icon(c,R.drawable.ic_settings,getString(R.string.wm_settings)){main.navigate(R.id.settingsFragment)})
        })
        body.addView(Ui.space(c,28));body.addView(Ui.title(c,getString(R.string.wm_title_where),34));body.addView(Ui.space(c,10))
        body.addView(Ui.text(c,getString(R.string.wm_intro),16,tint=R.color.on_surface_secondary));body.addView(Ui.space(c,24))
        val journey=Ui.col(c,18)
        journey.addView(Ui.row(c).apply{
            addView(Ui.text(c,getString(R.string.wm_next_journey),18,true).apply{layoutParams=LinearLayout.LayoutParams(0,-2,1f)})
            addView(Ui.badge(c,if(repo.demo())getString(R.string.wm_practice) else getString(R.string.wm_live),if(repo.demo())R.color.risk_medium else R.color.purple_primary))
        })
        journey.addView(Ui.space(c,16));journey.addView(JourneyArtwork(c),LinearLayout.LayoutParams(-1,Ui.dp(c,112)))
        journey.addView(Ui.space(c,8));journey.addView(Ui.button(c,getString(R.string.wm_plan)){main.navigate(R.id.tripPlanningFragment)}.apply{icon=androidx.core.content.ContextCompat.getDrawable(c,R.drawable.ic_arrow);iconGravity=com.google.android.material.button.MaterialButton.ICON_GRAVITY_TEXT_END;iconPadding=Ui.dp(c,10);iconTint=textColors})
        body.addView(Ui.card(c,journey))
        resumeCard=Ui.card(c,Ui.rowItem(c,getString(R.string.wm_progress),getString(R.string.wm_back_to_route),R.drawable.ic_route){main.navigate(R.id.activeTripFragment)}).apply{visibility=View.GONE};body.addView(resumeCard)
        body.addView(Ui.section(c,getString(R.string.wm_reach)))
        val quick=Ui.col(c)
        val count=repo.contacts().size
        quick.addView(Ui.rowItem(c,getString(R.string.wm_your_circle),if(count==0)getString(R.string.wm_add_people) else if(count==1)getString(R.string.wm_one_contact) else getString(R.string.wm_people_count,count),R.drawable.ic_contacts){main.navigate(R.id.contactsFragment)})
        quick.addView(Ui.divider(c,64))
        quick.addView(Ui.rowItem(c,getString(R.string.wm_request_sos),getString(R.string.wm_alert_contacts),R.drawable.ic_shield,R.color.risk_high){sos()})
        quick.addView(Ui.divider(c,64))
        safetyRows(quick)
        body.addView(Ui.card(c,quick))
        body.addView(Ui.space(c,4));body.addView(Ui.notice(c,if(repo.demo())getString(R.string.wm_practice_on) else getString(R.string.wm_when_needed),if(repo.demo())getString(R.string.wm_practice_notice) else getString(R.string.wm_start_walk)))
        body.addView(Ui.space(c,24));body.addView(Ui.row(c).apply{addView(Ui.glyph(c,R.drawable.ic_lock,R.color.on_surface_secondary,15));addView(Ui.text(c,getString(R.string.wm_control),12,tint=R.color.on_surface_secondary).apply{setPadding(Ui.dp(c,7),0,0,0)})});body.addView(Ui.space(c,8))
        return Ui.scroll(c,body)
    }
    override fun onViewCreated(view:View,state:Bundle?){super.onViewCreated(view,state)
        main.tripViewModel.activeTrip.observe(viewLifecycleOwner){resumeCard?.visibility=if(it!=null)View.VISIBLE else View.GONE}
        if(!repo.prefs.getBoolean("onboarded",false))view.post{if(isAdded)Ui.dialog(requireContext()).setTitle(getString(R.string.wm_welcome))
            .setMessage(getString(R.string.wm_welcome_intro))
            .setPositiveButton(getString(R.string.wm_start)){_,_->repo.prefs.edit().putBoolean("onboarded",true).apply()}.setNeutralButton(getString(R.string.wm_add_circle)){_,_->repo.prefs.edit().putBoolean("onboarded",true).apply();main.navigate(R.id.contactsFragment)}.show()}
    }
    override fun onDestroyView(){resumeCard=null;super.onDestroyView()}
}
