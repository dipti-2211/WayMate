// Public documents are served directly from the app origin, without trackers or scripts.
export function privacyContact(c){
 const address=c.PRIVACY_CONTACT_EMAIL?.trim()||'';
 return address.length<=254&&/^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(address)?address:null;
}
export function installPrivacy(app,c){
 const email=privacyContact(c);
 const days=Number(c.RETENTION_DAYS||0);
 const retention=Number.isInteger(days)&&days>0?
  'New journeys are scheduled for removal '+days+' days after they finish, together with linked alerts and location records. Cleanup runs hourly. New standalone alerts use the same period after reaching a final status. Older records keep their original rules.':
  'Journey history stays on the service until you delete a finished journey or your server data.';
 const backupDays=Number(c.BACKUP_RETENTION_DAYS||0);
 if(!Number.isInteger(backupDays)||backupDays<0||backupDays>3650)throw Error('Invalid backup retention.');
 const backups=c.STORAGE_BACKEND==='supabase'?
  'The server stores encrypted journey records in Supabase PostgreSQL. Backup availability and retention depend on the database service plan.':backupDays?
  'New encrypted service backups are eligible for removal after '+backupDays+' days. The two most recent copies remain available for recovery. Cleanup follows the next successful backup. Older unmarked and separately archived copies require separate retirement.':
  'Encrypted backups remain until separately retired.';
 const contact=email?'<a href="mailto:'+email+'">'+email+'</a>':'Use the support contact from your pilot invitation.';
 const header="default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
 function page(reply,title,content){
  return reply.header('Content-Security-Policy',header).type('text/html').send(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · WayMate</title>
<style>
body{font:17px/1.6 system-ui,sans-serif;background:#f4f7ff;color:#14233e;margin:0}
main{max-width:42rem;margin:auto;padding:clamp(18px,5vw,48px);background:white}
h1,h2{line-height:1.2}h1{font-size:2rem}h2{font-size:1.24rem;margin-top:2rem}
strong,a{color:#184594;overflow-wrap:anywhere}
input,button{font:inherit;padding:.7rem;border-radius:10px;border:1px solid #647897}
input[type=password]{box-sizing:border-box;width:100%}label{display:block;margin:1rem 0}
button{background:#92242d;color:white;border:0;cursor:pointer}
</style><main><strong>WayMate</strong><h1>${title}</h1>${content}
<h2>Privacy support</h2><p>${contact} Never email an access code, tracking link, phone number or location.</p>
</main></html>`);
 }
 app.get('/privacy',async(_,reply)=>page(reply,'Privacy policy',`
<p>Updated 23 December 2026</p>
<p>WayMate helps you plan a walk, check in and request help. You choose when to start a live journey and who belongs in your Circle.</p>
<h2>What the app uses</h2>
<p>We use an installation identifier and session credentials to protect your account. Personal access codes are stored on the server as hashes. Keep your code private. Anyone with it can access your server data. You can create a single-use backup code in Service connection. We keep its digest for up to 365 days. Replacing or using it invalidates it. Confirming recovery closes existing sessions and invitations.</p>
<p>We use searches, start and destination points, routes and GPS readings to give directions and check your progress. During a live journey the phone can send precise location with the screen off or the app minimized. A foreground notification indicates monitoring. End the journey to stop monitoring. Withdrawing location permission stops new GPS access. An offline phone may be unable to close a link or stop an already scheduled server check-in.</p>
<p>We store the contact names, numbers and optional areas you enter, watch deadlines, the latest position, incident snapshots, acknowledgements and delivery status. Ask your contacts before adding them. Optional shake detection runs on the phone.</p>
<h2>Who can receive information</h2>
<p>Verified guardians can see your route, destination, last recorded position and check-in status. Stop sharing closes invitations once the service receives the request. Invitations last at most two hours. Anyone who gets both the invitation and its separate code can use them before verification.</p>
<p>Verified guardians can opt in to browser alerts for one live journey. The service stores the push endpoint with the encrypted invitation. Your browser’s push service receives an empty alert request and can see the timing. A generic safety alert can appear on your lock screen. Stop notifications on the dashboard or block site notifications in browser settings.</p>
<p>In supported builds you can opt in to automatic emergency texts from your SIM. Each selected Circle number and the message are processed by your carrier. Charges may apply. Texts already sent cannot be withdrawn.</p>
<p>Map tile providers can infer areas you view. OpenRouteService and OpenStreetMap search services can receive searches or coordinates. An external map app receives the location you open. Depending on the configured service, Plivo or Twilio and n8n process phone numbers and alert messages including last known location. Messages and calls can reach other people who use a shared device. A recipient can press 9 during a Plivo prompt to stop further automated voice calls from that traveller. We keep the opt-out with that account. Sending an alert does not guarantee anyone responds.</p>
<h2>Storage and deletion</h2>
<p>${retention} Unfinished journeys and unresolved alerts stay until deleted. Server deletion removes the installation, linked journeys, contacts, alerts and access credentials. It cannot recall delivered messages or remove carrier records. ${backups} Security event files contain event names and timestamps and are kept for ${Number(c.AUDIT_RETENTION_DAYS||14)} days when enabled.</p>
<p>On the phone, history and Circle contacts are separate. Clear the app’s storage only after ending journeys and syncing pending alerts. Clearing local storage does not delete server data.</p>
<p><a href="/delete-account">Delete your WayMate server account and data</a></p>`));
 // Browsers send an Origin on same-origin form POSTs. Never put a credential in a URL.
 app.get('/delete-account',async(_,reply)=>page(reply.header('Referrer-Policy','same-origin'),'Delete your WayMate account',`
<p>Finish all active journeys and alerts first. Deletion permanently removes this installation’s server history, contacts, alerts, sessions and private links. This action cannot be undone. Local data, backups and information already sent to providers are separate.</p>
<p>In WayMate, open Settings → Service connection, enter your personal code and choose Delete server data. You can also use the form below without reinstalling the app. If you saved a backup code, use Recover with a backup code in Service connection first. If both codes are lost or you used pilot enrollment, contact privacy support. Support cannot reveal codes or grant access without proof.</p>
<form action="/delete-account" method="post" autocomplete="off">
<label>Personal access code<input type="password" name="enrollment_code" required pattern="wm1_[a-zA-Z0-9_\\-]{32}" maxlength="36" autocomplete="off" spellcheck="false"></label>
<label><input type="checkbox" name="confirm" value="DELETE_MY_INSTALLATION" required> Permanently delete my WayMate server data</label>
<button type="submit">Delete server data</button></form>
<p><a href="/privacy">Read the privacy policy</a></p>`));
}
