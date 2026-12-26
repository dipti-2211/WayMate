package com.sheshield.app.util

import com.sheshield.app.data.model.LatLng
import com.sheshield.app.data.model.LocationFix

enum class HelpKind { POLICE, HOSPITAL, PUBLIC }
data class HelpPoint(val name:String,val point:LatLng,val kind:HelpKind,val source:String)

/** Name cross-checks and coordinate provenance in docs/HELP_DIRECTORY.md.
 * Coordinates rank listings only. Directions resolve the named facility, not a centroid.
 */
object HelpDirectory {
    private const val kp="https://kolkatapolice.gov.in/contact/"
    private const val bp="https://bidhannagarcitypolice.gov.in/police_station.php"
    private fun police(name:String,lat:Double,lng:Double,source:String=kp)=
        HelpPoint("$name Police Station",LatLng(lat,lng),HelpKind.POLICE,source)
    val places=listOf(
        police("New Market",22.5627183,88.3541137),
        police("Park Street",22.5516265,88.3564067),
        police("Muchipara",22.566664,88.3653411),
        police("Bidhannagar North",22.5917533,88.4179319,bp),
        police("Bidhannagar South",22.5701609,88.4136698,bp),
        HelpPoint("SSKM Hospital, 244 AJC Bose Road",LatLng(22.5399518,88.3423509),HelpKind.HOSPITAL,"https://ipgmer.gov.in/contact"),
        HelpPoint("Apollo Multispeciality Hospitals, 58 Canal Circular Road",LatLng(22.5742722,88.4015568),HelpKind.HOSPITAL,"https://www.apollohospitals.com/hospitals/apollo-hospitals-embypass-kolkata"),
        HelpPoint("Peerless Hospital, 360 Pancha Sayar",LatLng(22.4809641,88.3938205),HelpKind.HOSPITAL,"https://www.peerlesshospital.com/emergency-care.php"),
        HelpPoint("Victoria Memorial Hall",LatLng(22.5448,88.3426),HelpKind.PUBLIC,"https://victoriamemorial-cal.org/visit-us/")
    )
    fun nearest(fix:LocationFix,now:Long=System.currentTimeMillis()):List<Pair<HelpPoint,Int>>{
        if(!TripMath.validFix(fix,now)||fix.accuracy<=0)return emptyList()
        val p=LatLng(fix.latitude,fix.longitude)
        return places.map{it to TripMath.distance(p,it.point).toInt()}.filter{it.second<=5000}.sortedBy{it.second}
    }
}
