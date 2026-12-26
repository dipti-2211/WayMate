package com.sheshield.app.ui.screens

import android.Manifest
import com.sheshield.app.util.SimSosPolicy
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.*
import android.widget.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatDelegate
import com.google.android.material.materialswitch.MaterialSwitch
import com.sheshield.app.BuildConfig
import com.sheshield.app.R
import com.sheshield.app.ui.components.Ui
import com.sheshield.app.ui.components.BatteryProtection
import androidx.lifecycle.lifecycleScope

class SettingsFragment:ScreenFragment(){
    private var smsSwitch:MaterialSwitch?=null
    private var updatingSms=false
    private fun reflectSms(enabled:Boolean){updatingSms=true;smsSwitch?.isChecked=enabled;updatingSms=false}
    private val smsPermission=registerForActivityResult(ActivityResultContracts.RequestPermission()){granted->repo.prefs.edit().putBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),granted).apply();reflectSms(granted);if(!granted)Ui.info(requireContext(),"Device texting is off","SMS permission was not granted. You can still open your messaging app from an alert.")}
    override fun onCreateView(inflater:LayoutInflater,container:ViewGroup?,state:Bundle?):View{
        val c=requireContext();val body=page(getString(R.string.wm_settings))
        body.addView(Ui.section(c,getString(R.string.wm_experience)))
        val experience=Ui.col(c)
        val locales=listOf("en","hi","bn")
        val names=arrayOf("English","हिन्दी","বাংলা")
        val selectedLanguage=locales.indexOf(resources.configuration.locales[0].language).coerceAtLeast(0)
        experience.addView(Ui.rowItem(c,getString(R.string.wm_language),names[selectedLanguage],R.drawable.ic_journey){
            Ui.dialog(c).setTitle(R.string.wm_language).setSingleChoiceItems(names,selectedLanguage){dialog,index->
                dialog.dismiss()
                AppCompatDelegate.setApplicationLocales(androidx.core.os.LocaleListCompat.forLanguageTags(locales[index]))
            }.setNegativeButton(R.string.wm_cancel,null).show()
        })
        experience.addView(Ui.divider(c,64))
        val mode=repo.prefs.getInt("appearance",AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM)
        val appearance=when(mode){AppCompatDelegate.MODE_NIGHT_NO->getString(R.string.wm_light);AppCompatDelegate.MODE_NIGHT_YES->getString(R.string.wm_dark);else->getString(R.string.wm_system)}
        experience.addView(Ui.rowItem(c,getString(R.string.wm_appearance),appearance,R.drawable.ic_moon){
            Ui.dialog(c).setTitle(getString(R.string.wm_appearance)).setSingleChoiceItems(arrayOf(getString(R.string.wm_system),getString(R.string.wm_light),getString(R.string.wm_dark)),listOf(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM,AppCompatDelegate.MODE_NIGHT_NO,AppCompatDelegate.MODE_NIGHT_YES).indexOf(mode).coerceAtLeast(0)){dialog,index->
                val selected=listOf(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM,AppCompatDelegate.MODE_NIGHT_NO,AppCompatDelegate.MODE_NIGHT_YES)[index];repo.prefs.edit().putInt("appearance",selected).apply();dialog.dismiss();AppCompatDelegate.setDefaultNightMode(selected)
            }.setNegativeButton(getString(R.string.wm_cancel),null).show()
        })
        experience.addView(Ui.divider(c,64));experience.addView(Ui.rowItem(c,getString(R.string.wm_journey_mode),if(repo.demo())getString(R.string.wm_practice_mode) else getString(R.string.wm_live_mode),R.drawable.ic_route){
            Ui.dialog(c).setTitle(getString(R.string.wm_journey_mode)).setSingleChoiceItems(arrayOf(getString(R.string.wm_live_journeys),getString(R.string.wm_practice_alerts)),if(repo.demo())1 else 0){dialog,index->
                runAction{if(repo.active()!=null){Ui.error(c,"Finish your current journey before changing modes.");return@runAction};repo.setDemo(index==1);main.planningViewModel.reset();dialog.dismiss();main.nav.navigate(R.id.settingsFragment,null,androidx.navigation.NavOptions.Builder().setPopUpTo(R.id.settingsFragment,true).build())}
            }.setNegativeButton(getString(R.string.wm_cancel),null).show()
        });body.addView(Ui.card(c,experience))
        body.addView(Ui.section(c,getString(R.string.wm_route_comparison)))
        body.addView(Ui.card(c,Ui.toggle(c,"Salt Lake condition preview","Synthetic lighting, activity and pedestrian space on live routes. Actual safety remains unknown. Applies to new plans.",repo.prefs.getBoolean("condition_preview",false)){enabled->
            repo.prefs.edit().putBoolean("condition_preview",enabled).apply()
        }.first))
        body.addView(Ui.section(c,getString(R.string.wm_journey_alerts)));val alerts=Ui.col(c)
        val sensor=c.getSystemService(android.hardware.SensorManager::class.java).getDefaultSensor(android.hardware.Sensor.TYPE_ACCELEROMETER)
        val shake=Ui.toggle(c,getString(R.string.wm_shake),if(sensor==null)getString(R.string.wm_no_sensor) else getString(R.string.wm_shake_note),sensor!=null && repo.prefs.getBoolean("shake_sos",false)){on->
            repo.prefs.edit().putBoolean("shake_sos",on).apply()
        }
        shake.second.isEnabled=sensor!=null
        alerts.addView(shake.first)
        alerts.addView(Ui.divider(c))
        alerts.addView(Ui.toggle(c,getString(R.string.wm_arrival),if(BuildConfig.DEBUG)getString(R.string.wm_arrival_note) else "Cloud SMS requires a configured messaging service and approved contacts.",repo.prefs.getBoolean("arrival_sms",false)){enabled->
            repo.prefs.edit().putBoolean("arrival_sms",enabled).apply()
        }.first)
        alerts.addView(Ui.divider(c))
        alerts.addView(Ui.rowItem(c,getString(R.string.wm_permissions),getString(R.string.wm_permission_info),R.drawable.ic_bell){startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${c.packageName}")))})
        alerts.addView(Ui.divider(c))
        alerts.addView(Ui.toggle(c,getString(R.string.wm_battery),"Save your last position and alert your Circle if a low-battery phone stops updating.",repo.prefs.getBoolean("battery_protection",true)){enabled->
            repo.prefs.edit().putBoolean("battery_protection",enabled).apply()
            runAction{com.sheshield.app.util.BatteryReading.current(c)?.let{repo.sendBatteryHeartbeat(it)}}
        }.first)
        alerts.addView(Ui.divider(c,64));alerts.addView(Ui.rowItem(c,"Battery protection & demo","Server watch, last position and a 20-second walkthrough",R.drawable.ic_shield){runAction{BatteryProtection.show(c,repo,viewLifecycleOwner.lifecycleScope)}})
        alerts.addView(Ui.divider(c))
        if(SimSosPolicy.supported(BuildConfig.BUILD_TYPE)){val toggle=Ui.toggle(c,getString(R.string.wm_phone_sms),getString(R.string.wm_sim_note),repo.prefs.getBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),false) && c.checkSelfPermission(Manifest.permission.SEND_SMS)==android.content.pm.PackageManager.PERMISSION_GRANTED){checked->if(!updatingSms){
            if(checked){reflectSms(false);Ui.confirm(c,getString(R.string.wm_sim_enable),getString(R.string.wm_sim_charges),getString(R.string.wm_enable)){smsPermission.launch(Manifest.permission.SEND_SMS)}}else repo.prefs.edit().putBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),false).apply()
        }};smsSwitch=toggle.second;alerts.addView(toggle.first)};body.addView(Ui.card(c,alerts))
        body.addView(Ui.text(c,"Practice never sends real calls or texts. Delivery status and contact acknowledgement are shown separately.",13,tint=R.color.on_surface_secondary))
        body.addView(Ui.section(c,getString(R.string.wm_privacy)));val service=Ui.col(c)
        service.addView(Ui.rowItem(c,getString(R.string.wm_location_sharing),"Understand what is shared and when",R.drawable.ic_lock){Ui.info(c,"Your location & privacy","During a live journey, location is sent to your journey service. Your circle receives a recorded position during SOS, or can view your journey through a private link you share.\n\nLinks expire after two hours. You can stop sharing during the journey; finishing also closes access. Journey history can be deleted in Activity.")})
        service.addView(Ui.divider(c,64))
        service.addView(Ui.rowItem(c,"Privacy policy","How WayMate handles your information",R.drawable.ic_lock){openPolicy("privacy")})
        service.addView(Ui.divider(c,64))
        service.addView(Ui.rowItem(c,"Delete account and data","View deletion options and privacy support",R.drawable.ic_lock){openPolicy("delete-account")})
        service.addView(Ui.divider(c,64));service.addView(Ui.rowItem(c,getString(R.string.wm_connection),"Connection address and service availability",R.drawable.ic_settings){connection()});body.addView(Ui.card(c,service))
        body.addView(Ui.space(c,24));body.addView(Ui.text(c,"Waymate  ${BuildConfig.VERSION_NAME}",13,true,R.color.on_surface_secondary));body.addView(Ui.space(c,6));body.addView(Ui.text(c,"Designed around your journey.",13,tint=R.color.on_surface_secondary));body.addView(Ui.space(c,20))
        return Ui.scroll(c,body)
    }
    private fun openPolicy(page:String){
        val c=requireContext()
        val origin=if(BuildConfig.DEBUG)com.sheshield.app.data.network.ServiceCredentials.origin(repo.prefs)
            else BuildConfig.BACKEND_BASE_URL.trimEnd('/')
        val uri=Uri.parse(origin)
        if(uri.scheme!="https" || uri.host.isNullOrBlank() || uri.userInfo!=null || !uri.path.isNullOrEmpty() ||
            uri.query!=null || uri.fragment!=null){Ui.error(c,"Set the service address first.");return}
        runCatching{startActivity(Intent(Intent.ACTION_VIEW,Uri.parse("$origin/$page")))}
            .onFailure{Ui.error(c,"Open the service in a browser to view this page.")}
    }
    private fun secureCode(title:String,message:String,positive:String,onSaved:()->Unit){
        val prompt=Ui.dialog(requireContext()).setTitle(title).setMessage(message)
            .setCancelable(false).setPositiveButton(positive){_,_->onSaved()}
            .setNegativeButton(R.string.wm_cancel,null).create()
        prompt.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        prompt.show()
    }

    private fun connection(){
        val c=requireContext();val body=Ui.col(c,22)
        body.addView(Ui.notice(c,"Connection settings",if(BuildConfig.DEBUG)"Use the Waymate service address supplied for your installation. A temporary address works while its host is online." else "Use your personal access code to sign in. Keep the code private and save it in a password manager."));body.addView(Ui.space(c,20))
        val url=Ui.input(c,"API URL",repo.prefs.getString("backend_url",BuildConfig.BACKEND_BASE_URL)?:BuildConfig.BACKEND_BASE_URL);url.second.inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI;url.second.isEnabled=BuildConfig.DEBUG;body.addView(url.first)
        val code=Ui.input(c,getString(R.string.wm_enroll));code.second.inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD;code.second.isSaveEnabled=false
        code.first.helperText="Leave empty to keep the current session"
        body.addView(code.first)
        if(!repo.prefs.contains("installation_id")){
            val create=Ui.button(c,"Create personal access",true){
                Ui.dialog(c).setTitle("Your personal access code")
                    .setMessage("Read the privacy policy before continuing. Only you can save your code. Anyone with it can read or delete your server data. A lost code cannot be recovered by email.")
                    .setNeutralButton("Privacy policy"){_,_->openPolicy("privacy")}
                    .setNegativeButton(R.string.wm_cancel,null)
                    .setPositiveButton("I agree, create code"){_,_->runAction{
                        val access=repo.requestPersonalCode()
                        val prompt=Ui.dialog(c).setTitle("Save your code privately")
                            .setMessage("Save this code now. It is shown once. Activate it within 30 minutes.\n\n$access")
                            .setCancelable(false)
                            .setPositiveButton("Saved, sign in"){_,_->
                                runAction{
                                    repo.connectPersonal(access)
                                    code.second.text?.clear()
                                    Ui.info(c,"Connected","Reopen Service connection and create a backup code now so you can recover access.")
                                }
                            }
                            .setNegativeButton("Discard",null).create()
                        prompt.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        prompt.show()
                    }}.show()
            }
            create.visibility=View.GONE
            body.addView(create)
            runAction{if(runCatching{repo.ready().publicSignup}.getOrDefault(false))create.visibility=View.VISIBLE}
        }
        body.addView(Ui.button(c,"Recover with a backup code",true){
            val backup=code.second.text.toString().trim()
            val origin=com.sheshield.app.data.network.ServiceCredentials.origin(repo.prefs)
            if(!backup.matches(Regex("wmr_[A-Za-z0-9_-]{32}")) || url.second.text.toString().trim().trimEnd('/')!=origin){
                Ui.error(c,"Use the saved service address and enter your backup code above.");return@button
            }
            code.second.text?.clear()
            runAction{
                val replacement=repo.prepareRecovery(backup)
                secureCode("Save your new access code","Save this code privately before confirming within ten minutes. Confirming signs out every device, closes private links and invalidates both old codes. If the connection drops, try signing in with this new code.\n\n$replacement","Saved, recover"){
                    runAction{
                        repo.confirmRecovery(backup,replacement,origin)
                        Ui.info(c,"Account recovered","Sign in with your new access code, then create another backup code in Service connection.")
                    }
                }
            }
        })
        body.addView(Ui.button(c,getString(R.string.wm_save_connection)){
            runAction{
                val entered=code.second.text.toString().trim()
                if(entered.startsWith("wmr_")){
                    Ui.error(c,"Use Recover with a backup code to restore this account.");return@runAction
                }
                if(entered.startsWith("wm1_") || (!BuildConfig.DEBUG && entered.isNotEmpty() && repo.ready().publicSignup)){
                    val saved=com.sheshield.app.data.network.ServiceCredentials.origin(repo.prefs)
                    if(url.second.text.toString().trim().trimEnd('/')!=saved){
                        url.first.error="Save the service address separately first.";return@runAction
                    }
                    code.second.text?.clear()
                    repo.connectPersonal(entered)
                    Ui.info(c,"Connected","Your WayMate account is connected. Local history stays on this phone.")
                    return@runAction
                }
                if(repo.active()!=null){Ui.error(c,"End your current journey before changing its connection.");return@runAction}
                val target=url.second.text.toString().trim().trimEnd('/');val uri=Uri.parse(target)
                if(uri.scheme!="https"||uri.host.isNullOrBlank()||!uri.path.isNullOrEmpty()||uri.userInfo!=null||uri.query!=null||uri.fragment!=null){url.first.error="Enter the public HTTPS service address";return@runAction}
                if(uri.host?.endsWith(".n8n.cloud")==true){url.first.error="Use your Waymate API address. n8n is configured on the server.";return@runAction}
                repo.configureService(target,code.second.text.toString().trim())
                code.second.text?.clear();url.first.error=null;Ui.info(c,"Connection saved","Check service availability to review this connection.")
            }
        })
        repo.prefs.getString("installation_id",null)?.let{body.addView(Ui.text(c,"Installation ID • $it",13,tint=R.color.on_surface_secondary))}
        body.addView(Ui.section(c,"Service availability"));val status=Ui.text(c,"Run a check to see the available services.",15,tint=R.color.on_surface_secondary)
        body.addView(Ui.button(c,getString(R.string.wm_connection_check),true){runAction{
            status.text="Checking your connection…"
            try{val r=repo.ready();status.text="Walking routes: ${if(r.routing)"configured" else "unavailable"}\nWalking map: ${r.walkingData?.lowercase()?:"unknown"} ${r.walkingCollectedAt?.take(10).orEmpty()}\nStreet reports: ${r.streetReports}\nWider-area references: ${r.evidenceContext}\nContact calls: ${if(r.callbacks&&r.liveAlerts)"configured for approved recipients" else "unavailable"}\nCloud SMS: ${if(r.cloudSms)"configured for approved recipients" else "unavailable"}\n\nThis checks configuration. Message delivery and complete crime coverage require separate verification."}catch(e:Exception){status.text=com.sheshield.app.data.network.NetworkClient.message(e)}
        }});body.addView(Ui.space(c,16));body.addView(status);body.addView(Ui.space(c,16))
        val result=Ui.text(c,getString(R.string.wm_test_route_note),15,tint=R.color.on_surface_secondary)
        val test=Ui.button(c,getString(R.string.wm_test_route),true){}
        test.setOnClickListener {
            val saved=repo.prefs.getString("backend_url",BuildConfig.BACKEND_BASE_URL).orEmpty()
            if(url.second.text.toString().trim().trimEnd('/')!=saved.trimEnd('/') || !code.second.text.isNullOrEmpty()){
                result.text=getString(R.string.wm_save_before_test)
                return@setOnClickListener
            }
            runAction {
                test.isEnabled=false
                result.text=getString(R.string.wm_testing_route)
                try {
                    val meters=repo.checkWalkingRoute()
                    result.text=getString(R.string.wm_route_verified,meters)
                } catch(e:kotlinx.coroutines.CancellationException){throw e}
                catch(e:Exception){result.text=com.sheshield.app.data.network.NetworkClient.message(e)}
                finally{test.isEnabled=true}
            }
        }
        body.addView(test);body.addView(Ui.space(c,12));body.addView(result)
        if(repo.prefs.contains("installation_id")){
            body.addView(Ui.button(c,"Create a backup code",true){
                val personal=code.second.text.toString().trim()
                if(!personal.matches(Regex("wm1_[A-Za-z0-9_-]{32}"))){
                    Ui.error(c,"Enter your personal access code in the field above first.");return@button
                }
                code.second.text?.clear()
                Ui.confirm(c,"Replace any previous backup code?","Save the new code separately from your phone. Anyone holding it can take over the account.","Create code"){
                    runAction{
                        val backup=repo.issueBackup(personal)
                        secureCode("Save your backup code","This one-time code expires in 365 days. Save it separately from your personal access code. It is shown only once.\n\n$backup","Saved"){}
                    }
                }
            })
            body.addView(Ui.button(c,"Sign out of this installation",true){
                Ui.confirm(c,"Sign out?","This closes private links and all sessions for this installation. A personal code reconnects the same account. Pilot enrollment creates a new identity. Local history stays on this phone.","Sign out"){
                    runAction{repo.disconnect();result.text="Signed out. Local history is still on this phone."}
                }
            })
            body.addView(Ui.button(c,"Delete server data",true){
                Ui.confirm(c,"Delete this installation’s server data?","Enter your personal or pilot enrollment code in the field above before confirming. Journeys, alerts and links on the server will be deleted permanently. Local data and provider records are separate.","Delete server data"){
                    val entered=code.second.text.toString().trim()
                    code.second.text?.clear()
                    runAction{repo.disconnect(entered);result.text="Server data deleted. Local history is still on this phone."}
                }
            })
        }
        body.addView(Ui.space(c,24))
        val sheet=Ui.sheet(c,getString(R.string.wm_connection),body)
        sheet.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        sheet.setOnDismissListener{code.second.text?.clear()}
    }
    override fun onResume(){
        super.onResume()
        if(smsSwitch!=null && requireContext().checkSelfPermission(Manifest.permission.SEND_SMS)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            repo.prefs.edit().putBoolean(SimSosPolicy.setting(BuildConfig.BUILD_TYPE),false).apply()
            reflectSms(false)
        }
    }
    override fun onDestroyView(){smsSwitch=null;super.onDestroyView()}
}
