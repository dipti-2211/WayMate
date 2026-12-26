package com.sheshield.app.data.repository

import android.content.Context
import com.sheshield.app.BuildConfig
import com.sheshield.app.data.network.ServiceCredentials
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.reflect.TypeToken
import com.sheshield.app.data.model.*
import com.sheshield.app.data.network.NetworkClient
import com.sheshield.app.service.SyncWorker
import kotlinx.coroutines.Dispatchers
import com.sheshield.app.util.CheckInPolicy
import com.sheshield.app.util.ArrivalPolicy
import com.sheshield.app.util.SimSosPolicy
import com.sheshield.app.util.ArrivalChannel
import com.sheshield.app.util.NotificationHelper
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.UUID

class TripRepository private constructor(private val context: Context) {
    val dao=ServiceCredentials.protectedDao(AppDatabase.get(context).tripDao())
    val activeTrip=dao.observeActiveTrip()
    val history=dao.observeHistory()
    val prefs=context.getSharedPreferences("sheshield_prefs",Context.MODE_PRIVATE)
    val gson=Gson()
    private val mutex=Mutex()
    private val syncMutex=Mutex()
    private val api get()=NetworkClient.create(context)
    private suspend fun queue(event:OutboxEvent){
        val last=dao.queued().maxOfOrNull{it.createdAtMs}?:0L
        dao.enqueue(event.copy(createdAtMs=maxOf(event.createdAtMs,last+1)))
        SyncWorker.schedule(context)
    }
    companion object {
        @Volatile private var instance: TripRepository?=null
        fun get(context: Context)=instance?:synchronized(this) { instance?:TripRepository(context.applicationContext).also { instance=it } }
    }
    private fun json(value: Any)=gson.toJsonTree(value).asJsonObject
    suspend fun active()=dao.getActiveTrip()
    fun contacts(): List<TrustedContact> = runCatching { gson.fromJson<List<TrustedContact>>(ServiceCredentials.circle(prefs),object:TypeToken<List<TrustedContact>>(){}.type) }.getOrDefault(emptyList())
    suspend fun saveContacts(contacts: List<TrustedContact>)=mutex.withLock {
        ServiceCredentials.saveCircle(prefs,gson.toJson(contacts))
        active()?.takeIf{!it.isRehearsal}?.let{trip->
            dao.upsert(trip.copy(trustedContacts=gson.toJson(contacts),syncStatus="PENDING"))
            queue(OutboxEvent(UUID.randomUUID().toString(),trip.tripId,"v1/trips/${trip.tripId}/contacts",gson.toJson(mapOf("contacts" to contacts))))
        }
    }
    fun demo()=prefs.getBoolean("demo_mode",true)
    fun setDemo(enabled: Boolean){prefs.edit().putBoolean("demo_mode",enabled).apply()}
    private val enrollmentMutex=Mutex()
    suspend fun enroll()=enrollmentMutex.withLock {
        val origin=ServiceCredentials.origin(prefs)
        if(ServiceCredentials.token(prefs,origin)==null){
            val service=api
            val entered=ServiceCredentials.enrollment(prefs,origin)
            val s=service.enroll(mapOf("enrollment_code" to entered))
            ServiceCredentials.accept(prefs,origin,entered,s.token,s.installationId,s.refreshToken)
        }
    }
    suspend fun requestPersonalCode():String = enrollmentMutex.withLock {
        check(!prefs.contains("installation_id") && active()==null && dao.queued().isEmpty())
        api.register(mapOf("accept" to true)).personalCode.also {
            check(it.matches(Regex("wm1_[A-Za-z0-9_-]{32}")))
        }
    }
    suspend fun connectPersonal(entered:String)=enrollmentMutex.withLock {
        val origin=ServiceCredentials.origin(prefs)
        val previous=prefs.getString("installation_id",null)
        check(previous!=null || (active()==null && dao.queued().isEmpty()))
        val body=mutableMapOf("enrollment_code" to entered)
        if(previous!=null)body["expected_installation_id"]=previous
        val response=api.enroll(body)
        ServiceCredentials.acceptPersonal(prefs,origin,previous,response)
    }
    suspend fun issueBackup(personal:String):String=enrollmentMutex.withLock {
        check(active()==null && dao.queued().isEmpty())
        api.issueBackup(mapOf("enrollment_code" to personal)).backupCode.also {
            check(it.matches(Regex("wmr_[A-Za-z0-9_-]{32}")))
        }
    }
    private suspend fun recoveryRequest(backup:String):Map<String,String>{
        check(active()==null && dao.queued().isEmpty())
        val request=mutableMapOf("backup_code" to backup)
        prefs.getString("installation_id",null)?.let { request["expected_installation_id"]=it }
        return request
    }
    suspend fun prepareRecovery(backup:String):String=enrollmentMutex.withLock {
        api.prepareRecovery(recoveryRequest(backup)).personalCode.also {
            check(it.matches(Regex("wm1_[A-Za-z0-9_-]{32}")))
        }
    }
    suspend fun confirmRecovery(backup:String,newCode:String,expectedOrigin:String)=enrollmentMutex.withLock {
        check(ServiceCredentials.origin(prefs)==expectedOrigin)
        val body=recoveryRequest(backup)
        val response=api.confirmRecovery(body+("personal_code" to newCode))
        check(response.get("status")?.asString=="RECOVERED")
        ServiceCredentials.clear(prefs)
    }
    suspend fun configureService(target:String,entered:String)=enrollmentMutex.withLock {
        check(BuildConfig.DEBUG || target==BuildConfig.BACKEND_BASE_URL.trimEnd('/'))
        ServiceCredentials.configure(prefs,target,entered)
    }
    suspend fun disconnect(deleteCode:String?=null)=enrollmentMutex.withLock {
        check(active()==null && dao.queued().isEmpty()){"Finish the journey and sync pending alerts first."}
        if(deleteCode==null)api.logoutAll()
        else api.deleteInstallation(mapOf("enrollment_code" to deleteCode,"confirm" to "DELETE_MY_INSTALLATION"))
        ServiceCredentials.clear(prefs)
    }
    suspend fun ready()=api.ready()
    // Use fixed landmarks only. The check must not replace the traveller's current plan.
    suspend fun checkWalkingRoute():Int {
        enroll()
        val service=api
        check(service.places(mapOf("q" to "Indian Museum Kolkata")).places.isNotEmpty()){"No places returned for Indian Museum."}
        val plan=service.plan(json(mapOf("mode" to "LIVE", "condition_preview" to false,
            "origin" to Place("Esplanade, Kolkata",22.5641,88.3510),
            "destination" to Place("Indian Museum, Kolkata",22.5580,88.3510))))
        return plan.checkedWalkingDistance()
    }
    suspend fun search(query:String):List<Place>{enroll();return api.places(mapOf("q" to query)).places}
    private val batteryMutex=Mutex()
    suspend fun sendBatteryHeartbeat(reading:com.sheshield.app.util.BatteryReading)=batteryMutex.withLock {
        val t=active()?.takeUnless{it.isRehearsal}?:return@withLock
        val body=mutableMapOf<String,Any>("percent" to reading.percent,"charging" to reading.charging,"observed_at_ms" to reading.observedAtMs,"enabled" to prefs.getBoolean("battery_protection",true))
        if(System.currentTimeMillis()-t.lastUpdateMs in 0..600000&&t.accuracyMeters in 0f..1000f)
            body["location"]=LocationFix(t.lastLatitude,t.lastLongitude,t.accuracyMeters,t.lastUpdateMs)
        try{
            enroll();val watch=api.batteryHeartbeat(t.tripId,json(body))
            prefs.edit().putLong("battery_registered:${t.tripId}",watch.lastSeenAtMs).putString("battery_state:${t.tripId}",watch.state).remove("battery_error:${t.tripId}").apply()
        }catch(e:kotlinx.coroutines.CancellationException){throw e}
        catch(e:Exception){prefs.edit().putString("battery_error:${t.tripId}",NetworkClient.message(e)).apply();throw e}
    }
    suspend fun batteryWatch(t:ActiveTrip):BatteryWatch{enroll();return api.batteryWatch(t.tripId)}
    suspend fun startBatteryDemo(recipient:TrustedContact?=null):BatteryDemo{check(recipient==null||!demo()){"Practice does not send real messages."};enroll();return api.batteryDemo(json(mapOf("contacts" to (recipient?.let{listOf(it)}?:contacts()),"deliver_sms" to (recipient!=null))))}
    suspend fun batteryDemoStatus(id:String)=api.batteryDemoStatus(id)
    suspend fun cancelBatteryDemo(id:String)=api.cancelBatteryDemo(id)
    suspend fun plan(origin:Place?,destination:Place?,avoidAreaIds:List<String> = emptyList()):TripPlan=withContext(Dispatchers.IO){
        require(origin!=null&&destination!=null){"Choose both starting point and destination."}
        enroll();val plan=api.plan(json(mapOf("mode" to if(demo())"REHEARSAL" else "LIVE","origin" to origin,"destination" to destination,"avoid_area_ids" to avoidAreaIds,"condition_preview" to prefs.getBoolean("condition_preview",false))))
        dao.savePlan(SavedPlan(json=gson.toJson(plan)));plan
    }
    suspend fun comparePlan(plan:TripPlan,preference:String,extraMinutes:Int):TripPlan=withContext(Dispatchers.IO){
        enroll();val updated=api.compare(plan.id,json(mapOf("preference" to preference,"max_extra_minutes" to extraMinutes)));dao.savePlan(SavedPlan(json=gson.toJson(updated)));updated
    }
    suspend fun nearby(trip:ActiveTrip):NearbyPlacesResponse{
        check(!trip.isRehearsal){"Nearby walking options use your live GPS position."}
        val fix=com.sheshield.app.util.LocationProvider(context).current();enroll();return api.nearby(trip.tripId,json(mapOf("origin" to fix)))
    }
    suspend fun recordedPlan():TripPlan=withContext(Dispatchers.IO){
        val plan=context.assets.open("rehearsal_plan.json").bufferedReader().use{gson.fromJson(it,TripPlan::class.java)}
        dao.savePlan(SavedPlan(json=gson.toJson(plan)));plan
    }
    suspend fun savedPlan():TripPlan?=dao.getPlan()?.let{runCatching{gson.fromJson(it.json,TripPlan::class.java)}.getOrNull()}
    suspend fun start(plan:TripPlan,route:RouteOption,departure:DepartureProtection=DepartureProtection()):ActiveTrip=mutex.withLock {
        check((plan.mode=="REHEARSAL")==demo()){"Journey mode changed. Calculate the route again."}
        check(dao.getActiveTrip()==null){"Finish your current journey before starting another."}
        val trip=if(plan.mode=="REHEARSAL") ActiveTrip(tripId="LOCAL-${UUID.randomUUID()}",originLat=plan.origin.latitude,originLng=plan.origin.longitude,
            destinationLat=plan.destination.latitude,destinationLng=plan.destination.longitude,destinationLabel=plan.destination.label,
            selectedRouteId=route.routeId,routeJson=gson.toJson(route),mode=plan.mode,trustedContacts="[]")
        else{enroll();val previous=prefs.getString("pending_start_plan",null);val key=if(previous==plan.id+":"+route.routeId)prefs.getString("pending_start_key",null)?:UUID.randomUUID().toString() else UUID.randomUUID().toString()
            prefs.edit().putString("pending_start_plan",plan.id+":"+route.routeId).putString("pending_start_key",key).apply()
            val started=api.start(key,json(mapOf("plan_id" to plan.id,"route_id" to route.routeId,"contacts" to contacts(),"departure_protection" to departure)))
            rememberCheckIn(started)
            fromRemote(started).also{prefs.edit().remove("pending_start_plan").remove("pending_start_key").apply()}}
        prefs.edit().putString("departure_protection:${trip.tripId}",gson.toJson(departure)).remove("departure_state:${trip.tripId}").remove("sync_error").putBoolean("replay_paused",false).apply();dao.upsert(trip);trip
    }
    private fun fromRemote(t:RemoteTrip,local:ActiveTrip?=null)=ActiveTrip(tripId=t.id,originLat=t.origin.latitude,originLng=t.origin.longitude,
        destinationLat=t.destination.latitude,destinationLng=t.destination.longitude,destinationLabel=t.destination.label,selectedRouteId=t.route.routeId,
        state=runCatching{TripState.valueOf(t.state)}.getOrDefault(TripState.ACTIVE),startedAtMs=t.startedAtMs,
        lastLatitude=local?.lastLatitude?:t.lastLocation?.latitude?:t.origin.latitude,lastLongitude=local?.lastLongitude?:t.lastLocation?.longitude?:t.origin.longitude,
        lastUpdateMs=local?.lastUpdateMs?:t.lastLocation?.timestampMs?:0,accuracyMeters=local?.accuracyMeters?:t.lastLocation?.accuracy?:0f,
        repeatSeconds=t.checkIn?.takeIf{it.status=="SCHEDULED"||it.status=="PENDING"}?.repeatSeconds?:0,
        checkInDeadlineMs=if(t.checkIn!=null&&t.checkIn.status in listOf("PENDING","SCHEDULED"))t.checkIn.deadlineMs else 0,checkInId=t.checkIn?.id?:"",trustedContacts=gson.toJson(t.contacts),
        routeJson=gson.toJson(t.route),mode=t.mode,sosId=t.sosId?:"",endedAtMs=t.endedAtMs?:0,version=t.version,
        progressIndex=local?.progressIndex?:0,lastCheckInAtMs=t.checkIn?.promptAtMs?.takeIf{it>0}?:local?.lastCheckInAtMs?:0)
    suspend fun updateLocation(tripId:String,fix:LocationFix,progress:Int)=mutex.withLock {
        val t=active()?.takeIf{it.tripId==tripId}?:return@withLock
        if(fix.timestampMs<t.lastUpdateMs)return@withLock
        dao.upsert(t.copy(lastLatitude=fix.latitude,lastLongitude=fix.longitude,lastUpdateMs=fix.timestampMs,accuracyMeters=fix.accuracy,progressIndex=progress))
    }
    suspend fun uploadLocation(tripId:String,fix:LocationFix){val t=active()?.takeIf{it.tripId==tripId}?:return;if(t.isRehearsal)return
        runCatching{enroll();api.location(t.tripId,fix)}.onSuccess{remote->mergeRemote(remote)}.onFailure{mutex.withLock{active()?.takeIf{it.tripId==tripId}?.let{dao.upsert(it.copy(syncStatus="OFFLINE"))}}}
    }
    fun departureProtection(trip:ActiveTrip):DepartureProtection=runCatching{gson.fromJson(prefs.getString("departure_protection:${trip.tripId}",null),DepartureProtection::class.java)}.getOrNull()?:DepartureProtection()
    fun isDepartureCheck(trip:ActiveTrip)=trip.checkInId.startsWith("departure-")||
        (prefs.getString("server_event:${trip.tripId}",null)==trip.checkInId&&prefs.getString("check_kind:${trip.tripId}",null)=="DEVIATION")
    private fun rememberCheckIn(remote:RemoteTrip) {
        prefs.edit().putString("sos_channel:${remote.id}",remote.sosChannel).apply()
        remote.departureProtection?.let{prefs.edit().putString("departure_protection:${remote.id}",gson.toJson(it)).apply()}
        if(remote.departureGraceUntilMs>0)prefs.edit().putLong("departure_grace:${remote.id}",remote.departureGraceUntilMs).apply()
        remote.checkIn?.let { event ->
            prefs.edit().putString("server_event:${remote.id}",event.id)
                .putString("check_kind:${remote.id}",event.kind?:"SEGMENT").putBoolean("delivery_ready:${remote.id}",event.deliveryReady)
                .putLong("companion_seen:${remote.id}",event.companionSeenAtMs?:0L).apply()
        }
    }
    private suspend fun mergeRemote(remote:RemoteTrip)=mutex.withLock {
        val local=dao.getTripById(remote.id)?:return@withLock
        if(local.isEnded||remote.version<local.version)return@withLock
        rememberCheckIn(remote)
        if(dao.queued().any{it.tripId==remote.id})return@withLock
        // Rejected or stale offline proof must not silently cancel the phone's unanswered check.
        if(local.state==TripState.CHECK_IN_PENDING&&isDepartureCheck(local)&&remote.state=="ACTIVE"&&remote.checkIn?.id!=local.checkInId)return@withLock
        if(local.repeatSeconds>0&&local.checkInDeadlineMs>0&&remote.state=="ACTIVE"&&remote.checkIn?.id!=local.checkInId)return@withLock
        // A fresh authoritative ACTIVE response completes recovery even if an offline SAFE command was rejected.
        if(remote.state!="SOS_ACTIVE"&&prefs.getString("quiet_trip",null)==remote.id)prefs.edit().remove("quiet_trip").apply()
        if(remote.state=="ACTIVE"&&remote.checkIn?.status!="PENDING")prefs.edit().remove("disarm_pending:${remote.id}").apply()
        val merged=CheckInPolicy.openIfDue(fromRemote(remote,local),System.currentTimeMillis())
        // The server may have reached the deadline before this phone woke up.
        if(merged.state==TripState.SOS_ACTIVE&&merged.sosId.isNotBlank()&&dao.getIncident(merged.sosId)==null){
            val device=SimSosPolicy.deviceOwnsTrip(remote.sosChannel)
            val now=System.currentTimeMillis()
            val pending=SosIncident(merged.sosId,merged.tripId,merged.mode,if(device)"DEVICE_ONLY" else "REQUESTED",
                location=remote.lastLocation,contacts=remote.contacts,createdAtMs=now,sosChannel=remote.sosChannel)
            dao.saveIncident(SavedIncident(pending.id,gson.toJson(pending)))
            prefs.edit().putString("latest_sos",pending.id).apply()
            NotificationHelper.cancelCheckInNotification(context)
            // An authenticated deadline may beat the local service by a tick.
            // Never act on a queued manual SOS, a stale watch or a cloud-owned alert.
            if(remote.checkIn?.status=="SOS" && remote.checkIn.id==remote.deviceTimeoutId &&
                SimSosPolicy.acceptRemoteTimeout(local,remote.sosChannel,remote.deviceTimeoutId,now)){
                sendDeviceSos(pending)
            }
            if(!quiet(merged))NotificationHelper.showSos(context,pending)
        }
        dao.upsert(merged)
    }
    suspend fun rehearsalCheckIn(tripId:String)=mutex.withLock {
        val t=active()?:return@withLock
        val now=System.currentTimeMillis()
        if(t.tripId!=tripId||!t.isRehearsal||t.repeatSeconds>0||t.state!=TripState.ACTIVE||now-t.lastCheckInAtMs<60000)return@withLock
        prefs.edit().putString("check_kind:${t.tripId}","SEGMENT").apply()
        dao.upsert(t.copy(state=TripState.CHECK_IN_PENDING,checkInId=UUID.randomUUID().toString(),
            checkInDeadlineMs=now+20000,lastCheckInAtMs=now))
    }
    suspend fun departureCheck(tripId:String,readings:List<LocationFix>,revision:Int)=mutex.withLock {
        val t=active()?:return@withLock
        val protection=departureProtection(t)
        if(t.tripId!=tripId||!protection.enabled||t.state!=TripState.ACTIVE||prefs.getBoolean("disarm_pending:${t.tripId}",false)||t.route()?.revision!=revision||System.currentTimeMillis()<prefs.getLong("departure_grace:${t.tripId}",0))return@withLock
        val eventId="departure-${UUID.randomUUID()}";val started=System.currentTimeMillis();if(CheckInPolicy.scheduled(t)&&started>=t.lastCheckInAtMs)return@withLock
        val deadline=minOf(started+protection.windowSeconds*1000L,t.checkInDeadlineMs.takeIf{CheckInPolicy.scheduled(t)}?:Long.MAX_VALUE)
        prefs.edit().putString("check_kind:${t.tripId}","DEVIATION").remove("departure_state:${t.tripId}").apply()
        dao.upsert(t.copy(state=TripState.CHECK_IN_PENDING,checkInId=eventId,checkInDeadlineMs=deadline,lastCheckInAtMs=started,syncStatus=if(t.isRehearsal)"SYNCED" else "PENDING"))
        if(!t.isRehearsal)queue(OutboxEvent(eventId,t.tripId,"v1/trips/${t.tripId}/check-ins",gson.toJson(mapOf("event_id" to eventId,"kind" to "DEVIATION","window_seconds" to protection.windowSeconds,"deadline_ms" to deadline,"route_revision" to revision,"fixes" to readings))))
    }
    suspend fun openScheduledWatch(tripId:String,eventId:String)=mutex.withLock {
        val t=active()?:return@withLock
        if(t.tripId!=tripId||t.checkInId!=eventId)return@withLock
        val due=CheckInPolicy.openIfDue(t,System.currentTimeMillis())
        if(due!=t)dao.upsert(due)
    }
    suspend fun armWatch(tripId:String,seconds:Int,repeat:Boolean)=mutex.withLock {
        require(seconds in 20..1800){"Choose a watch lasting up to 30 minutes."}
        val t=active()?:error("Start a journey first.")
        check(t.tripId==tripId&&t.state==TripState.ACTIVE&&!CheckInPolicy.scheduled(t)){"A watch is already active or the journey changed."}
        check(t.isRehearsal||seconds>=60){"Choose at least one minute."}
        prefs.edit().putString("check_kind:${t.tripId}","PERSONAL").apply()
        val eventId="watch-${UUID.randomUUID()}"
        val start=System.currentTimeMillis()
        if(repeat){
            dao.upsert(CheckInPolicy.schedule(t,seconds,start,eventId))
            if(!t.isRehearsal)queue(OutboxEvent(eventId,t.tripId,"v1/trips/${t.tripId}/check-ins",
                gson.toJson(mapOf("event_id" to eventId,"kind" to "RECURRING","repeat_seconds" to seconds,"started_at_ms" to start))))
            return@withLock
        }
        val deadline=start+seconds*1000L
        dao.upsert(t.copy(state=TripState.CHECK_IN_PENDING,checkInId=eventId,checkInDeadlineMs=deadline,
            lastCheckInAtMs=System.currentTimeMillis(),syncStatus=if(t.isRehearsal)"SYNCED" else "PENDING"))
        if(!t.isRehearsal){
            val body=mutableMapOf<String,Any>("event_id" to eventId,"kind" to "PERSONAL","window_seconds" to seconds,"deadline_ms" to deadline)
            if(System.currentTimeMillis()-t.lastUpdateMs in 0..60000 && t.accuracyMeters in 0f..50f)
                body["location"]=LocationFix(t.lastLatitude,t.lastLongitude,t.accuracyMeters,t.lastUpdateMs)
            queue(OutboxEvent(eventId,t.tripId,"v1/trips/${t.tripId}/check-ins",gson.toJson(body)))
        }
    }
    suspend fun confirmSafe(tripId:String,eventId:String,stopRepeating:Boolean=false){
        val expired=mutex.withLock{
            val t=active()?:return@withLock false
            if(t.tripId!=tripId||t.checkInId!=eventId)return@withLock false
            val stopping=stopRepeating&&CheckInPolicy.scheduled(t)
            if(!stopping&&!CheckInPolicy.pending(t,tripId,eventId))return@withLock false
            val answered=System.currentTimeMillis()
            if(answered>=t.checkInDeadlineMs)return@withLock true
            if(isDepartureCheck(t))prefs.edit().putLong("departure_grace:${t.tripId}",answered+180000).remove("departure_state:${t.tripId}").apply()
            val body=mutableMapOf<String,Any>("status" to "SAFE","resolved_at_ms" to answered)
            if(stopRepeating)body["stop_repeating"]=true
            val updated=if(t.repeatSeconds>0&&!stopRepeating){
                val next="watch-${UUID.randomUUID()}"
                body["next_event_id"]=next
                prefs.edit().putString("check_kind:$tripId","PERSONAL").apply()
                CheckInPolicy.schedule(t,t.repeatSeconds,answered,next)
            }else t.copy(state=TripState.ACTIVE,repeatSeconds=0,checkInDeadlineMs=0,lastCheckInAtMs=answered,
                syncStatus=if(t.isRehearsal)"SYNCED" else "PENDING")
            if(!t.isRehearsal)prefs.edit().putBoolean("disarm_pending:$tripId",true).apply()
            dao.upsert(updated)
            if(!t.isRehearsal)queue(OutboxEvent(UUID.randomUUID().toString(),tripId,"v1/trips/$tripId/check-ins/$eventId/resolve",gson.toJson(body)))
            NotificationHelper.cancelCheckInNotification(context)
            false
        }
        if(expired)createSos("TIMEOUT",expectedTrip=tripId,expectedEvent=eventId)
    }
    fun quiet(t:ActiveTrip)=t.state==TripState.SOS_ACTIVE && prefs.getString("quiet_trip",null)==t.tripId
    fun arrivalChannel(t:ActiveTrip)=ArrivalPolicy.channel(t,prefs.getBoolean("arrival_sms",false),contacts().isNotEmpty(),BuildConfig.DEBUG && prefs.getBoolean("device_sms",false))
    fun arrivalKey(t:ActiveTrip)="arrival:"+t.tripId
    suspend fun arrivalStatus(t:ActiveTrip):List<String>{
        val key=arrivalKey(t)
        return when(prefs.getString(key,null)){
            "SIM"->com.sheshield.app.util.SmsHelper.statuses(context,key,gson.fromJson<List<TrustedContact>>(t.trustedContacts,object:TypeToken<List<TrustedContact>>(){}.type).map{it.phone})
            "CLOUD"->if(dao.queued().any{it.tripId==t.tripId && it.path.endsWith("/end")})listOf("Waiting for connection") else api.arrival(t.tripId).statuses
            "PRACTICE"->listOf("Practice only · no message sent")
            else->emptyList()
        }
    }
    suspend fun end(cancelled:Boolean=false,expectedId:String?=null,arrival:ArrivalChannel?=null):Boolean=mutex.withLock {
        val t=active()?:return@withLock false
        if(expectedId!=null && expectedId!=t.tripId)return@withLock false
        if(arrival!=null && (cancelled||arrival!=arrivalChannel(t)))return@withLock false
        val key=arrivalKey(t)
        val now=System.currentTimeMillis()
        if(!t.isRehearsal)prefs.edit().putBoolean("disarm_pending:${t.tripId}",true).apply()
        dao.upsert(t.copy(state=if(cancelled)TripState.CANCELLED else TripState.COMPLETED,endedAtMs=System.currentTimeMillis(),repeatSeconds=0,checkInDeadlineMs=0,syncStatus=if(t.isRehearsal)"SYNCED" else "PENDING"))
        if(t.sosId.isNotBlank())cancelIncidentLocal(t.sosId)
        if(!t.isRehearsal){dao.queued().filter{it.tripId==t.tripId&&(it.path.contains("check-ins")||it.path=="v1/sos")}.forEach{dao.acknowledge(it.id)}
            queue(OutboxEvent(UUID.randomUUID().toString(),t.tripId,"v1/trips/${t.tripId}/end",gson.toJson(mapOf("cancelled" to cancelled,"notify_arrival" to (arrival==ArrivalChannel.CLOUD),"arrived_at_ms" to now))))}
        if(arrival!=null)prefs.edit().putString(key,arrival.name).apply()
        if(arrival==ArrivalChannel.SIM){
            val people=gson.fromJson<List<TrustedContact>>(t.trustedContacts,object:TypeToken<List<TrustedContact>>(){}.type)
            com.sheshield.app.util.SmsHelper.sendSosMessages(context,people.map{it.phone},key,arrival=true)
        }
        true
    }
    private fun deviceOptIn()=SimSosPolicy.supported(BuildConfig.BUILD_TYPE) &&
        prefs.getBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),false)

    private suspend fun sendDeviceSos(incident:SosIncident)=withContext(Dispatchers.IO){
        if(!SimSosPolicy.deviceOwnsTrip(incident.sosChannel))return@withContext
        val phones=SimSosPolicy.recipients(BuildConfig.BUILD_TYPE,deviceOptIn(),
            incident.mode,incident.cancelled,incident.status,incident.contacts.map{it.phone},contacts().map{it.phone})
        if(phones.isNotEmpty())com.sheshield.app.util.SmsHelper.sendSosMessages(context,phones,incident.id)
    }

    suspend fun createSos(trigger:String,standaloneLocation:LocationFix?=null,expectedTrip:String="",expectedEvent:String="",silent:Boolean=false):SosIncident? {val result=mutex.withLock {
        val t=active()
        if(expectedTrip.isNotBlank() && t?.tripId!=expectedTrip)return null
        if(expectedTrip.isNotBlank() && expectedEvent.isBlank() && t?.state==TripState.SOS_ACTIVE)return null
        if(trigger=="TIMEOUT"||expectedEvent.isNotBlank()){
            if(t==null||!CheckInPolicy.pending(t,expectedTrip,expectedEvent))return null
            if(trigger=="TIMEOUT"&&System.currentTimeMillis()<t.checkInDeadlineMs)return null
        }
        if(t?.sosId?.isNotBlank()==true)incident(t.sosId,false)?.let{return@withLock it}
        val mode=t?.mode?:if(demo())"REHEARSAL" else "LIVE"
        if(t==null)prefs.getString("latest_sos",null)?.let{latest->incident(latest,false)?.takeIf{!it.cancelled&&it.mode==mode&&it.tripId==null&&it.status in listOf("REQUESTED","CONTACTING","PENDING","REQUEST_UNKNOWN","DEVICE_ONLY","SMS_PARTIAL","SMS_DELIVERED","SMS_UNCONFIRMED")&&System.currentTimeMillis()-it.createdAtMs<300000}?.let{return@withLock it}}
        val key=UUID.randomUUID().toString()
        val loc=standaloneLocation?.takeIf{it.timestampMs>=(t?.lastUpdateMs?:0)}?:t?.takeIf{it.lastUpdateMs>0}?.let{LocationFix(it.lastLatitude,it.lastLongitude,it.accuracyMeters,it.lastUpdateMs)}
        val recipients=if(t!=null)runCatching{gson.fromJson<List<TrustedContact>>(t.trustedContacts,object:TypeToken<List<TrustedContact>>(){}.type)}.getOrDefault(emptyList())else contacts()
        // A standalone SIM SOS stays local. It must never be re-sent by a cloud outbox.
        val localOnly=t==null && mode=="LIVE" && (deviceOptIn() || ServiceCredentials.origin(prefs).isBlank())
        val channel=if(localOnly)"device" else t?.let{prefs.getString("sos_channel:${it.tripId}",null)}
        val device=mode=="LIVE" && SimSosPolicy.deviceOwnsTrip(channel)
        val state=when{mode=="REHEARSAL"->"REQUESTED";device->"DEVICE_ONLY";else->"PENDING"}
        val incident=SosIncident(id="LOCAL-SOS-$key",tripId=t?.tripId,mode=mode,status=state,sosChannel=channel,
            location=loc,contacts=if(mode=="REHEARSAL")listOf(TrustedContact("Aditi (demo)","+910000000001"),TrustedContact("Riya (demo)","+910000000002"))else recipients,
            timeline=listOf(TimelineEvent(key,"REQUESTED",if(mode=="REHEARSAL")"Rehearsal alert. No real messages or calls." else if(device)"SOS saved on this phone. Check device SMS status or contact your circle directly." else "SOS saved on this phone; contacting available channels.",atMs=System.currentTimeMillis())),createdAtMs=System.currentTimeMillis())
        dao.saveIncident(SavedIncident(incident.id,gson.toJson(incident)));prefs.edit().putString("latest_sos",incident.id).apply()
        prefs.edit().putString("quiet_trip",if(silent)t?.tripId else null).apply()
        if(t!=null)dao.upsert(t.copy(state=TripState.SOS_ACTIVE,sosId=incident.id,repeatSeconds=0,checkInDeadlineMs=0))
        if(mode!="REHEARSAL" && !localOnly){
            val body=mutableMapOf<String,Any>("mode" to mode,"trigger" to trigger,"check_in_kind" to if(t!=null&&isDepartureCheck(t))"DEVIATION" else "PERSONAL","contacts" to recipients);if(t!=null)body["trip_id"]=t.tripId;if(loc!=null)body["location"]=loc
            if(trigger=="TIMEOUT"&&t!=null){
                body["check_in_id"]=t.checkInId
                body["deadline_ms"]=t.checkInDeadlineMs
            }
            queue(OutboxEvent(key,t?.tripId?:"","v1/sos",gson.toJson(body),expiresAtMs=System.currentTimeMillis()+300000))
        }
        if(device && (trigger!="TIMEOUT" || SimSosPolicy.recentDeadline(t?.checkInDeadlineMs?:0,System.currentTimeMillis()))){
            sendDeviceSos(incident)
        }
        incident
    }
        NotificationHelper.cancelCheckInNotification(context)
        if(!silent)NotificationHelper.showSos(context,result)
        return result
    }
    suspend fun incident(id:String,refresh:Boolean=true):SosIncident? {
        val saved=dao.getIncident(id)?:return null;var incident=gson.fromJson(saved.json,SosIncident::class.java)
        if(incident.mode=="REHEARSAL"&&!incident.cancelled){
            val elapsed=System.currentTimeMillis()-incident.createdAtMs
            val states=listOf(0L to "Rehearsal SOS saved",2000L to "Calling Aditi (demo)",6000L to "Aditi: no answer",8000L to "Calling Riya (demo)",12000L to "Riya acknowledged the alert")
            incident=incident.copy(status=if(elapsed>=12000)"ACKNOWLEDGED" else "CONTACTING",timeline=states.filter{elapsed>=it.first}.mapIndexed{i,p->TimelineEvent("demo-$i",if(i==4)"ACKNOWLEDGED" else "SIMULATED",p.second,atMs=incident.createdAtMs+p.first)})
        }else if(refresh&&!id.startsWith("LOCAL"))runCatching{api.incident(id)}.onSuccess{incident=it}
        dao.saveIncident(SavedIncident(incident.id,gson.toJson(incident)));return incident
    }
    private suspend fun cancelIncidentLocal(id:String){val old=incident(id,false)?:return;dao.saveIncident(SavedIncident(id,gson.toJson(old.copy(cancelled=true,status="CANCELLED",timeline=old.timeline+TimelineEvent(UUID.randomUUID().toString(),"CANCELLED","Future escalation cancelled. Sent messages cannot be recalled.",atMs=System.currentTimeMillis())))))}
    suspend fun cancelSos(id:String)=mutex.withLock{
        check(id==prefs.getString("latest_sos",null)){"The alert changed. Review the current alert before cancelling."}
        cancelIncidentLocal(id)
        prefs.edit().remove("quiet_trip").apply()
        if(!id.startsWith("LOCAL"))queue(OutboxEvent(UUID.randomUUID().toString(),"","v1/sos/$id/cancel","{}"))
        else dao.queued().filter{it.path=="v1/sos"&&"LOCAL-SOS-${it.id}"==id}.forEach{dao.acknowledge(it.id)}
        active()?.takeIf{it.sosId==id}?.let{dao.upsert(it.copy(state=TripState.ACTIVE,sosId="",checkInDeadlineMs=0,lastCheckInAtMs=System.currentTimeMillis()))}
    }
    suspend fun sync()=syncMutex.withLock {
        // Upgrade existing journeys too: older versions kept only the Circle
        // snapshot from journey start. Existing SOS incidents remain immutable.
        mutex.withLock {
            active()?.takeIf{!it.isRehearsal}?.let{trip->
                val saved=gson.toJson(contacts())
                if(trip.trustedContacts!=saved && !(saved=="[]" && prefs.contains("secure_trusted_contacts") && runCatching{ServiceCredentials.circle(prefs)}.getOrNull()!="[]")){
                    dao.upsert(trip.copy(trustedContacts=saved,syncStatus="PENDING"))
                    queue(OutboxEvent(UUID.randomUUID().toString(),trip.tripId,"v1/trips/${trip.tripId}/contacts",gson.toJson(mapOf("contacts" to contacts()))))
                }
            }
        }
        while(true){val e=dao.queued().firstOrNull()?:break
            if(e.expiresAtMs>0&&System.currentTimeMillis()>e.expiresAtMs){dao.acknowledge(e.id);val message="The server update expired. Check device SMS status or contact your circle directly.";repoError(message);markAlertFailure(e,"EXPIRED",message);continue}
            try{enroll();val result=api.command(e.path,e.id,gson.fromJson(e.payload,JsonObject::class.java))
                if(e.path=="v1/sos"){
                    val incident=gson.fromJson(result,SosIncident::class.java)
                    mutex.withLock{
                        val local=dao.getIncident("LOCAL-SOS-${e.id}")?.let{gson.fromJson(it.json,SosIncident::class.java)}
                        val ended=e.tripId.isNotBlank()&&dao.getTripById(e.tripId)?.isEnded==true
                        if(local?.cancelled==true||ended){
                            dao.saveIncident(SavedIncident(incident.id,gson.toJson(incident.copy(cancelled=true,status="CANCELLED"))))
                            queue(OutboxEvent(UUID.randomUUID().toString(),e.tripId,"v1/sos/${incident.id}/cancel","{}"))
                        }else{
                            dao.saveIncident(SavedIncident(incident.id,gson.toJson(incident)))
                            prefs.edit().putString("latest_sos",incident.id).putString("sms_incident:${incident.id}","LOCAL-SOS-${e.id}").apply()
                            active()?.takeIf{it.tripId==e.tripId}?.let{dao.upsert(it.copy(sosId=incident.id))}
                        }
                    }
                }
                if(e.path.contains("check-ins")) {
                    val confirmed=gson.fromJson(result,RemoteTrip::class.java)
                    mutex.withLock {
                        val local=dao.getTripById(e.tripId)
                        if(local!=null&&!local.isEnded&&confirmed.version>=local.version){
                            // Ignore older location responses still in flight when a watch was answered or stopped.
                            dao.upsert(local.copy(version=confirmed.version))
                            rememberCheckIn(confirmed)
                        }
                    }
                    if(e.path.endsWith("/resolve"))prefs.edit().remove("disarm_pending:${e.tripId}").apply()
                }
                if(e.path.endsWith("/end"))prefs.edit().remove("disarm_pending:${e.tripId}").apply()
                dao.acknowledge(e.id)
            }catch(error:Exception){
                if(error is retrofit2.HttpException && error.code()==401)repoError("Session expired. Cloud alerts are unconfirmed. Call your Circle directly if you need help.")
                if(error is retrofit2.HttpException && error.code() in listOf(400,404,409,410,422)){dao.acknowledge(e.id);repoError(NetworkClient.message(error));markAlertFailure(e,"FAILED",NetworkClient.message(error));continue}
                return@withLock
            }
        }
        active()?.takeUnless{it.isRehearsal}?.let{runCatching{api.trip(it.tripId)}.onSuccess{mergeRemote(it)}}
    }
    private suspend fun markAlertFailure(event:OutboxEvent,status:String,message:String){
        if(event.path!="v1/sos")return
        val local=incident("LOCAL-SOS-${event.id}",false)?:return
        val visibleStatus=if(local.sosChannel=="device")local.status else status
        dao.saveIncident(SavedIncident(local.id,gson.toJson(local.copy(status=visibleStatus,timeline=local.timeline+TimelineEvent(UUID.randomUUID().toString(),status,message,atMs=System.currentTimeMillis())))))
    }
    private fun repoError(message:String){prefs.edit().putString("sync_error",message).apply()}
    suspend fun nextDemoCheckIn()=mutex.withLock{active()?.takeIf{it.isRehearsal&&it.state==TripState.ACTIVE&&it.repeatSeconds==0}?.let{dao.upsert(it.copy(lastCheckInAtMs=0))}}
    suspend fun share(trip:ActiveTrip,contact:TrustedContact):ShareResponse {
        check(!trip.isRehearsal && contacts().any{it.phone==contact.phone}){"Choose a live Circle contact."}
        enroll()
        val invite=api.share(trip.tripId,json(mapOf("phone" to contact.phone)))
        check(invite.code?.matches(Regex("[0-9]{8}"))==true){"Verified sharing is unavailable on this service."}
        return invite
    }
    suspend fun revokeShares(trip:ActiveTrip){enroll();api.revokeShares(trip.tripId)}
    suspend fun deliveryCheck():DeliveryCheck {enroll();return api.deliveryCheck(json(mapOf("contacts" to contacts())))}
    suspend fun sendCompanion(trip:ActiveTrip,contact:TrustedContact):CompanionMessage {
        check(!trip.isRehearsal){"Practice does not send real messages."}
        check(active()?.tripId==trip.tripId){"This journey has ended."}
        check(contacts().any{it.phone==contact.phone}){"Choose someone from your Circle."}
        val choice="${trip.tripId}:${contact.phone}"
        val keyName="companion_key:$choice"
        val key=prefs.getString(keyName,null)?:UUID.randomUUID().toString().also{prefs.edit().putString(keyName,it).apply()}
        enroll();val result=api.companionSms(trip.tripId,key,json(mapOf("contact" to contact)))
        // Retain the key when the response is lost, preventing duplicate messages on a retry.
        prefs.edit().remove(keyName).apply();return result
    }
    suspend fun companionMessage(id:String):CompanionMessage {enroll();return api.companionMessage(id)}
    suspend fun reroute(trip:ActiveTrip,avoidAhead:Int?=null,avoidAreaId:String?=null,viaPlaceId:String?=null):RerouteProposal {
        check(!trip.isRehearsal){"Alternatives from your GPS position are available in live journeys. Practice uses a simulated position."}
        check(active()?.tripId==trip.tripId){"This journey has ended."}
        val fix=com.sheshield.app.util.LocationProvider(context).current()
        check(com.sheshield.app.util.TripMath.validFix(fix)&&fix.accuracy>0&&fix.accuracy<=50){"GPS is uncertain. Wait for a fresh position accurate to 50 m and try again."}
        enroll()
        val remote=api.location(trip.tripId,fix.copy(sequence=fix.timestampMs))
        mergeRemote(remote)
        val body=mutableMapOf<String,Any>("origin" to fix)
        if(avoidAhead!=null)body["avoid_ahead_meters"]=avoidAhead
        if(avoidAreaId!=null)body["avoid_area_id"]=avoidAreaId
        if(viaPlaceId!=null)body["via_place_id"]=viaPlaceId
        return api.reroute(trip.tripId,json(body))
    }
    suspend fun acceptRoute(proposal:RerouteProposal,route:RouteOption){
        check(active()?.tripId==proposal.tripId){"This journey has ended."}
        check(System.currentTimeMillis()<proposal.expiresAtMs){"These alternatives expired. Find another way again."}
        sync()
        val fix=com.sheshield.app.util.LocationProvider(context).current()
        check(com.sheshield.app.util.TripMath.validFix(fix)&&fix.accuracy>0&&fix.accuracy<=50){"Wait for an accurate GPS position before accepting."}
        enroll();api.location(proposal.tripId,fix.copy(sequence=fix.timestampMs))
        val choice="${proposal.proposalId}:${route.routeId}"
        val key=if(prefs.getString("route_choice",null)==choice)prefs.getString("route_choice_key",null)?:UUID.randomUUID().toString() else UUID.randomUUID().toString()
        prefs.edit().putString("route_choice",choice).putString("route_choice_key",key).apply()
        mutex.withLock{
            val local=active()?.takeIf{it.tripId==proposal.tripId&&!it.isEnded}?:error("This journey has ended.")
            check(dao.queued().none{it.tripId==proposal.tripId}){"A check-in update is awaiting server confirmation. Try accepting again after it syncs."}
            val response=api.command("v1/trips/${proposal.tripId}/route",key,json(mapOf("proposal_id" to proposal.proposalId,"route_id" to route.routeId,"route_revision" to route.revision,"expected_check_in_id" to if(local.state==TripState.CHECK_IN_PENDING)local.checkInId else "")))
            val remote=gson.fromJson(response,RemoteTrip::class.java)
            if(remote.version>=local.version)dao.upsert(CheckInPolicy.openIfDue(fromRemote(remote,local),System.currentTimeMillis()).copy(progressIndex=0))
        }
        prefs.edit().putLong("departure_grace:${proposal.tripId}",System.currentTimeMillis()+60000).remove("departure_state:${proposal.tripId}").putInt("off_route_fixes",0).putBoolean("arrival_ready",false).remove("route_choice").remove("route_choice_key").apply()
    }
    suspend fun deleteTrip(trip:ActiveTrip){
        if(!trip.isRehearsal)api.deleteTrip(trip.tripId)
        check(trip.isEnded)
        val prefsEdit=prefs.edit()
        val status=context.getSharedPreferences("sms_status",Context.MODE_PRIVATE)
        val statusEdit=status.edit()
        val ids=dao.incidents().filter { saved->
            runCatching{gson.fromJson(saved.json,SosIncident::class.java).tripId==trip.tripId}.getOrDefault(false)
        }.map{it.id}
        ids.forEach { id->
            dao.deleteIncident(id)
            if(prefs.getString("latest_sos",null)==id)prefsEdit.remove("latest_sos")
            prefsEdit.remove("sms_incident:$id")
            status.all.keys.filter{it.startsWith("sms:$id:")}.forEach{statusEdit.remove(it)}
        }
        prefs.all.keys.filter{it.endsWith(":"+trip.tripId) && it!=arrivalKey(trip)}.forEach{prefsEdit.remove(it)}
        prefsEdit.apply()
        statusEdit.apply()
        dao.clearTripQueue(trip.tripId)
        dao.delete(trip.tripId)
        val key=arrivalKey(trip)
        if(prefs.contains(key)){
            val sms=context.getSharedPreferences("sms_status",Context.MODE_PRIVATE)
            val edit=sms.edit()
            sms.all.keys.filter{it.startsWith("sms:$key:")}.forEach{edit.remove(it)}
            edit.apply()
            prefs.edit().remove(key).apply()
        }
    }
}
