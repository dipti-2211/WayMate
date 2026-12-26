package com.sheshield.app.ui.viewmodel

import android.app.Application
import android.content.Intent
import androidx.lifecycle.*
import com.sheshield.app.data.model.*
import com.sheshield.app.data.repository.TripRepository
import com.sheshield.app.service.TripTrackingService
import com.sheshield.app.util.NotificationHelper
import com.sheshield.app.util.ArrivalChannel
import kotlinx.coroutines.launch

class TripViewModel(app:Application):AndroidViewModel(app){
    val repo=TripRepository.get(app)
    val activeTrip=repo.activeTrip.asLiveData()
    val history=repo.history.asLiveData()
    fun startTracking(){getApplication<Application>().startForegroundService(Intent(getApplication(),TripTrackingService::class.java).setAction(TripTrackingService.ACTION_START))}
    fun confirmSafe(t:ActiveTrip){viewModelScope.launch{repo.confirmSafe(t.tripId,t.checkInId);repo.sync()}}
    fun silentSos(){
        viewModelScope.launch {
            val ctx=getApplication<Application>()
            val gps=com.sheshield.app.util.LocationProvider(ctx)
            val fix=if(repo.active()==null&&!repo.demo()&&gps.permitted())kotlinx.coroutines.withTimeoutOrNull(2000){
                runCatching{gps.current()}.getOrNull()
            } else null
            repo.createSos("MANUAL",fix,silent=true)
            repo.sync()
        }
    }
    fun endTrip(id:String,arrival:ArrivalChannel?,onEnded:(Boolean)->Unit){viewModelScope.launch{
        if(!repo.end(expectedId=id,arrival=arrival)){onEnded(false);return@launch}
        getApplication<Application>().stopService(Intent(getApplication(),TripTrackingService::class.java));NotificationHelper.cancelCheckInNotification(getApplication());onEnded(true);repo.sync()}}
}
class PlanningViewModel(app:Application):AndroidViewModel(app){
    val repo=TripRepository.get(app)
    var origin:Place?=null
    var destination:Place?=null
    var plan:TripPlan?=null
    var selectedRouteId:String?=null
    fun clearPlan(){plan=null;selectedRouteId=null}
    fun chooseOrigin(place:Place){origin=place;clearPlan()}
    fun chooseDestination(place:Place){destination=place;clearPlan()}
    fun reset(){origin=null;destination=null;clearPlan()}

}
