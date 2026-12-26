package com.sheshield.app.ui.screens

import android.os.Bundle
import android.view.*
import android.widget.*
import com.sheshield.app.R
import com.sheshield.app.data.model.*
import com.sheshield.app.ui.components.*
import com.sheshield.app.util.LocationProvider

class TripPlanningFragment:ScreenFragment(){
    private var picker:RouteMapRenderer?=null
    private lateinit var originButton:com.google.android.material.button.MaterialButton
    private lateinit var destinationButton:com.google.android.material.button.MaterialButton
    private lateinit var coordinates:TextView
    private lateinit var findButton:com.google.android.material.button.MaterialButton
    private val vm get()=main.planningViewModel
    override fun onCreateView(inflater:LayoutInflater,container:ViewGroup?,state:Bundle?):View{
        val c=requireContext();val body=page(getString(R.string.wm_plan))
        if(repo.demo())body.addView(Ui.badge(c,"Practice · simulated alerts",R.color.risk_medium))
        body.addView(Ui.title(c,getString(R.string.wm_walk),32));body.addView(Ui.space(c,10));body.addView(Ui.text(c,getString(R.string.wm_choose_both),16,tint=R.color.on_surface_secondary));body.addView(Ui.space(c,24))
        val endpoints=Ui.col(c,16)
        originButton=Ui.button(c,getString(R.string.wm_starting_point),true){chooseEndpoint(true)}.apply{gravity=Gravity.START or Gravity.CENTER_VERTICAL;icon=androidx.core.content.ContextCompat.getDrawable(c,R.drawable.ic_location);iconTint=textColors;maxLines=2}
        destinationButton=Ui.button(c,getString(R.string.wm_destination),true){chooseEndpoint(false)}.apply{gravity=Gravity.START or Gravity.CENTER_VERTICAL;icon=androidx.core.content.ContextCompat.getDrawable(c,R.drawable.ic_search);iconTint=textColors;maxLines=2}
        coordinates=Ui.text(c,"",13,tint=R.color.on_surface_secondary)
        endpoints.addView(Ui.text(c,getString(R.string.wm_from),11,true,R.color.on_surface_secondary));endpoints.addView(originButton);endpoints.addView(Ui.space(c,20));endpoints.addView(Ui.text(c,getString(R.string.wm_to),11,true,R.color.on_surface_secondary));endpoints.addView(destinationButton);endpoints.addView(coordinates)
        body.addView(Ui.card(c,endpoints))
        body.addView(Ui.card(c,Ui.col(c).apply{addView(Ui.rowItem(c,getString(R.string.wm_my_position),null,R.drawable.ic_location){currentLocation()});addView(Ui.divider(c,64));addView(Ui.rowItem(c,getString(R.string.wm_map_pick),null,R.drawable.ic_map){chooseMap(null)})}))
        findButton=Ui.button(c,getString(R.string.wm_routes)){
            if(vm.origin==null||vm.destination==null){Ui.error(c,"Select both endpoints first. Search a place, use your position, or pick points on the map.");return@button}
            runAction{
                val origin=vm.origin!!;val destination=vm.destination!!
                findButton.isEnabled=false;originButton.isEnabled=false;destinationButton.isEnabled=false;findButton.text=getString(R.string.wm_calculating)
                vm.clearPlan()
                try{
                    val plan=repo.plan(origin,destination)
                    if(vm.origin!=origin||vm.destination!=destination)return@runAction
                    vm.plan=plan;vm.selectedRouteId=(plan.routes.firstOrNull())?.routeId;main.navigate(R.id.routeComparisonFragment)
                }finally{if(isAdded){findButton.isEnabled=true;originButton.isEnabled=true;destinationButton.isEnabled=true;findButton.text=getString(R.string.wm_routes)}}
            }
        };body.addView(findButton);body.addView(Ui.space(c,20))
        body.addView(Ui.text(c,getString(R.string.wm_compare),14,tint=R.color.on_surface_secondary))
        body.addView(Ui.section(c,getString(R.string.wm_familiar)));body.addView(Ui.card(c,Ui.rowItem(c,getString(R.string.wm_try_demo),getString(R.string.wm_demo_detail),R.drawable.ic_walk){recordedDemo()}))
        refresh();return Ui.scroll(c,body)
    }
    private fun refresh(){
        originButton.text=vm.origin?.label?.substringBefore(',')?:getString(R.string.wm_starting_point);originButton.contentDescription="Starting point: ${vm.origin?.label?:"not selected"}"
        destinationButton.text=vm.destination?.label?.substringBefore(',')?:getString(R.string.wm_destination);destinationButton.contentDescription="Destination: ${vm.destination?.label?:"not selected"}"
        coordinates.visibility=View.GONE
    }
    private fun select(place:Place,origin:Boolean){if(origin)vm.chooseOrigin(place)else vm.chooseDestination(place);refresh()}
    private fun chooseEndpoint(origin:Boolean){val c=requireContext();val items=if(origin)arrayOf(getString(R.string.wm_search_start),getString(R.string.wm_map_select),getString(R.string.wm_use_current))else arrayOf(getString(R.string.wm_search_end),getString(R.string.wm_map_select))
        Ui.dialog(c).setTitle(if(origin)getString(R.string.wm_start_point) else getString(R.string.wm_end_point)).setItems(items){_,which->when(which){0->search(origin);1->chooseMap(origin);2->currentLocation()}}.show()
    }
    private fun search(origin:Boolean){
        val c=requireContext();val content=Ui.col(c,16);val field=Ui.input(c,getString(R.string.wm_search_kolkata));content.addView(field.first)
        val results=Ui.col(c);val list=Ui.scroll(c,results)
        val dialog=Ui.dialog(c).setTitle(if(origin)getString(R.string.wm_find_start) else getString(R.string.wm_find_end)).setView(content).setNegativeButton(getString(R.string.wm_close),null).create()
        val button=Ui.button(c,getString(R.string.wm_search)){
            if(field.second.text.toString().trim().length<3){field.first.error="Enter at least 3 characters";return@button};field.first.error=null
            runAction{results.removeAllViews();results.addView(Ui.text(c,getString(R.string.wm_finding),15,tint=R.color.on_surface_secondary));try{
                val places=repo.search(field.second.text.toString().trim());results.removeAllViews()
                if(places.isEmpty())results.addView(Ui.text(c,"No places found. Try a landmark or select a map point."))
                val counts=places.groupingBy{it.label}.eachCount()
                places.forEach{place->val label=if((counts[place.label]?:0)>1)"${place.label}\n${"%.5f".format(place.latitude)}, ${"%.5f".format(place.longitude)}" else place.label;results.addView(Ui.rowItem(c,place.label.substringBefore(','),label.substringAfter(',',""),R.drawable.ic_location){select(place,origin);dialog.dismiss()});results.addView(Ui.divider(c,64))}
            }catch(e:Exception){results.removeAllViews();throw e}}
        }
        content.addView(button);content.addView(list,LinearLayout.LayoutParams(-1,Ui.dp(c,280)));dialog.show()
    }
    private fun currentLocation(){val provider=LocationProvider(requireContext());if(!provider.permitted()){main.requestLocation{if(it)currentLocation()else Ui.error(requireContext(),"You can select a starting point on the map instead.")};return}
        runAction{val fix=provider.current();select(Place("Current location",fix.latitude,fix.longitude),true)}
    }
    private fun chooseMap(origin:Boolean?){
        val c=requireContext();val map=RouteMapRenderer(c);picker=map
        val content=Ui.col(c,12);content.addView(Ui.text(c,getString(R.string.wm_select_pin),15));content.addView(map.view,LinearLayout.LayoutParams(-1,Ui.dp(c,360)));map.view.onStart();map.view.onResume()
        map.onReady={map.endpoints(vm.origin,vm.destination,true)}
        val dialog=Ui.dialog(c).setTitle(getString(R.string.wm_map_point)).setView(content).setNegativeButton(getString(R.string.wm_close),null).create()
        map.onPick={place->
            if(origin!=null){select(place,origin);dialog.dismiss()}
            else Ui.dialog(c).setTitle(getString(R.string.wm_which_pin)).setItems(arrayOf(getString(R.string.wm_start_point),getString(R.string.wm_end_point))){_,which->select(place,which==0);dialog.dismiss()}.show()
        }
        dialog.setOnDismissListener{map.view.onPause();map.view.onStop();map.destroy();picker=null};dialog.show()
    }
    private fun recordedDemo(){
        fun openDemo(){runAction{
            if(repo.active()!=null)error("Finish your current journey first.")
            val plan=repo.recordedPlan()
            repo.setDemo(true)
            vm.reset()
            vm.plan=plan
            vm.selectedRouteId=plan.routes.firstOrNull()?.routeId
            main.navigate(R.id.routeComparisonFragment)
        }}
        if(repo.demo())openDemo() else Ui.confirm(requireContext(),getString(R.string.wm_switch_to),
            getString(R.string.wm_demo_stop),getString(R.string.wm_switch_demo)){openDemo()}
    }
    override fun onDestroyView(){picker?.destroy();picker=null;super.onDestroyView()}
}
