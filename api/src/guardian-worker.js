// No share token, viewer credential, contact, position or route in notification storage.
self.addEventListener('push',event=>{
 event.waitUntil(self.registration.showNotification('WayMate safety alert',{
  body:'Check on your contact now. Open your verified journey for details.'
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const tabs=windows.filter(c=>/^\/share\/[a-f0-9]{48}$/.test(new URL(c.url).pathname));
  if(tabs.length===1)return tabs[0].focus();
  return self.clients.openWindow('/guardian-alert');
 })());
});
