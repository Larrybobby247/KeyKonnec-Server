// Interactive Demo Generator.
// A demo is a normal, fully isolated Hotel flagged isDemo:true with its own generated data. The demo dashboard reuses the
// real KeyKonnec API handlers by mounting them on /api/demo/:token, behind a token check that scopes every request to one demo.
// Demo hotels never send email, WhatsApp or webhooks, never touch Paystack, and are hidden from customer lists and platform totals.
const crypto=require('crypto'),mongoose=require('mongoose'),express=require('express'),rate=require('express-rate-limit'),{z}=require('zod'),cron=require('node-cron');
const D=require('./models'),inv=require('./inventory'),pricing=require('./pricing'),bill=require('./billing'),pdf=require('./pdf'),xl=require('./excel'),plans=require('./plans'),demoData=require('./demoData'),flag=require('./demoFlag'),mail=require('./mail'),svc=require('./bookingService');
const buildRouter=require('./demoRoutes'),mountAdmin=require('./demoAdmin');
const OID=x=>new mongoose.Types.ObjectId(String(x)),day=x=>new Date(x).toISOString().slice(0,10),sha=x=>crypto.createHash('sha256').update(String(x)).digest('hex'),hex=n=>crypto.randomBytes(n).toString('hex'),r2=n=>Math.round(n*100)/100;
const DAY=864e5,utc=d=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())),add=(d,n)=>new Date(+d+n*DAY);
const fail=(status,message)=>Object.assign(new Error(message),{status});
const esc=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const TYPES=['hotel','shortlet','serviced'],TYPE_NAME={hotel:'Hotel',shortlet:'Shortlet',serviced:'Serviced Apartment'};
const DEFAULT_COLOUR='#0D2B2A',DEFAULT_DAYS=14;
const OWNER_NAMES=['Adaeze Okafor','Tunde Adeyemi','Ngozi Eze','Emeka Obi','Aisha Bello','Segun Balogun','Kemi Adebisi','Yusuf Mohammed'];
// Collections that belong to one demo hotel and are cleared, snapshotted and restored together.
const OWNED=[['Branch','hotel'],['Subscription','hotel'],['RoomType','hotel'],['Room','hotel'],['Hold','hotel'],['Reservation','hotel'],['Payment','hotel'],['Audit','hotel'],['Notification','hotel'],['Task','hotel'],['Promo','hotel'],['PriceRule','hotel'],['Feedback','hotel'],['Enquiry','hotel'],['GuestNote','hotel'],['Block','hotel'],['Commission','hotel'],['IcalFeed','hotel'],['Approval','hotel']];

exports.statusOf=d=>d.status==='disabled'?'disabled':d.convertedCustomerId?'converted':(d.expiresAt&&d.expiresAt<=new Date()?'expired':'active');
const view=(d,extra={})=>({id:String(d._id),businessName:d.businessName,businessType:d.businessType||'hotel',city:d.city||'',branding:d.branding||{},status:exports.statusOf(d),createdAt:d.createdAt,expiresAt:d.expiresAt,lastActivityAt:d.lastActivityAt,counts:d.counts||{},adminNotes:d.adminNotes||'',convertedCustomerId:d.convertedCustomerId?String(d.convertedCustomerId):null,disabledAt:d.disabledAt||null,resetAt:d.resetAt||null,token:d.token,dashboardPath:`/demo/${d.token}`,bookingPath:`/demo/${d.token}/book`,...extra});
const labelOf=t=>({demo_opened:'Demo dashboard opened',booking_site_opened:'Booking website opened',room_management_viewed:'Room management viewed',room_details_viewed:'Room details viewed',reservation_created:'Reservation created',reservation_checked_in:'Guest checked in',reservation_checked_out:'Guest checked out',reservation_cancelled:'Reservation cancelled',reservation_edited:'Reservation edited',simulated_payment_completed:'Simulated payment recorded',receipt_downloaded:'Receipt downloaded',whatsapp_opened:'WhatsApp simulator opened',whatsapp_booking_created:'Booking completed in WhatsApp simulator',report_viewed:'Report viewed',room_added:'Room added',room_edited:'Room updated',guest_updated:'Guest updated',demo_reset:'Demo reset'}[t]||t);

// ---------- activity tracking (privacy conscious: event type and time only, no personal details) ----------
const seen=new Map(),THROTTLE=45000;
const record=async(demo,type,meta)=>{if(!demo||!type)return;try{await D.DemoActivity.create({demo:demo._id,type,meta:meta||{}});await D.DemoEnvironment.updateOne({_id:demo._id},{lastActivityAt:new Date()})}catch(e){console.error('demo activity:',e.message)}};
exports.record=record;
function eventFor(method,rel){
 if(method==='GET'){
  if(rel==='site')return 'booking_site_opened';
  if(rel==='room-types'||rel==='rooms'||rel==='inventory')return 'room_management_viewed';
  if(/^room-types\/[a-f0-9]{24}$/.test(rel))return 'room_details_viewed';
  if(/^reports\//.test(rel))return 'report_viewed';
  if(/^payments\/[a-f0-9]{24}\/receipt$/.test(rel)||/^site\/booking\/[^/]+\/receipt$/.test(rel))return 'receipt_downloaded';
  return null}
 if(method==='POST'){
  if(rel==='site/book'||rel==='reservations')return 'reservation_created';
  if(rel==='site/chat')return 'whatsapp_message';
  if(/^reservations\/[a-f0-9]{24}\/manual-payments$/.test(rel))return 'simulated_payment_completed';
  if(/^reservations\/[a-f0-9]{24}\/check-in$/.test(rel))return 'reservation_checked_in';
  if(/^reservations\/[a-f0-9]{24}\/check-out$/.test(rel))return 'reservation_checked_out';
  if(/^reservations\/[a-f0-9]{24}\/cancel$/.test(rel))return 'reservation_cancelled';
  if(rel==='room-types'||rel==='rooms'||rel==='tasks')return 'room_added';
  return null}
 if(method==='PATCH'||method==='PUT'){
  if(/^(room-types|rooms)\//.test(rel))return 'room_edited';
  if(/^reservations\//.test(rel))return 'reservation_edited';
  if(/^guests\//.test(rel))return 'guest_updated';
  return null}
 return null}

// ---------- data lifecycle ----------
async function clearDemoData(demo,hotelId){
 const tids=(await D.RoomType.find({hotel:hotelId}).select('_id').lean()).map(t=>t._id);
 await D.Night.deleteMany({roomType:{$in:tids}});
 await Promise.all(OWNED.map(([n])=>D[n].deleteMany({hotel:hotelId})));
 await D.User.deleteMany({'memberships.hotel':hotelId});
 await D.DemoChat.deleteMany({demo:demo._id});await D.DemoRequest.deleteMany({demo:demo._id});
}
async function takeSnapshot(demo,hotelId){
 const snap={Hotel:await D.Hotel.findById(hotelId).lean(),User:await D.User.find({'memberships.hotel':hotelId}).lean()};
 for(const [n] of OWNED)snap[n]=await D[n].find(n==='Branch'?{hotel:hotelId}:{hotel:hotelId}).lean();
 const tids=(snap.RoomType||[]).map(t=>t._id);
 snap.Night=await D.Night.find({roomType:{$in:tids}}).lean();
 await D.DemoEnvironment.updateOne({_id:demo._id},{snapshot:snap});
 return snap}
async function restoreSnapshot(demo){
 const snap=demo.snapshot;if(!snap)throw fail(409,'This demo has no saved starting point to restore.');
 const hotelId=demo.hotel;
 await clearDemoData(demo,hotelId);
 if(snap.Hotel)await D.Hotel.replaceOne({_id:hotelId},snap.Hotel,{upsert:true});
 for(const [n] of OWNED)if(snap[n]&&snap[n].length)await D[n].insertMany(snap[n]);
 if(snap.User&&snap.User.length)await D.User.insertMany(snap.User);
 if(snap.Night&&snap.Night.length)await D.Night.insertMany(snap.Night);
 await D.DemoEnvironment.updateOne({_id:demo._id},{resetAt:new Date(),lastActivityAt:new Date()});
 flag.remember(hotelId);
 return snap}
exports.purge=async demo=>{
 const hotelId=demo.hotel;
 try{await clearDemoData(demo,hotelId)}catch(e){console.error('demo purge data:',e.message)}
 await D.Hotel.deleteOne({_id:hotelId});await D.DemoActivity.deleteMany({demo:demo._id});await D.DemoEnvironment.deleteOne({_id:demo._id});
 flag.forget(hotelId);
};

// ---------- create a demo environment ----------
exports.createDemo=async({businessName,businessType='hotel',city,logo,brandColour,expiresAt,createdBy})=>{
 const name=String(businessName||'').trim().replace(/\s+/g,' ');
 if(name.length<2||name.length>80)throw fail(400,'Enter the hotel or business name (2 to 80 characters).');
 if(!TYPES.includes(businessType))throw fail(400,'Choose a valid business type.');
 const now=new Date(),seed=hex(16),token='dk_'+hex(24),slug='demo-'+hex(5);
 let exp=expiresAt?new Date(expiresAt):add(now,DEFAULT_DAYS);
 if(isNaN(exp)||exp<=now)exp=add(now,DEFAULT_DAYS);if(exp>add(now,365))throw fail(400,'The demo can run for at most 365 days.');
 await plans.seed();
 const planDoc=await D.Plan.findOne({key:'professional'});
 if(!planDoc)throw fail(500,'Demo plan is not configured.');
 const branding={colour:/^#[0-9a-fA-F]{6}$/.test(String(brandColour||''))?brandColour:DEFAULT_COLOUR,initials:demoData.initialsOf(name),logo:logo||''};
 let hotel,branch,owner,demo;
 try{
  hotel=await D.Hotel.create({isDemo:true,name,slug,currency:'NGN',status:'active',depositPercent:100,taxPercent:0,logo:branding.logo||'',phone:'+2348000000000',address:(city||'Lagos')+', Nigeria',policies:{checkInTime:'2:00 PM',checkOutTime:'12:00 PM',cancellation:'Free cancellation up to 24 hours before check-in.'},website:{status:'draft'}});
  branch=await D.Branch.create({hotel:hotel._id,name:businessType==='hotel'?'Main branch':'Main property',address:(city||'Lagos')+', Nigeria',status:'active'});
  const R=demoData.rng(seed);
  owner=await D.User.create({name:OWNER_NAMES[Math.floor(R()*OWNER_NAMES.length)],email:`owner.${slug}@demo.keykonnec.test`,passwordHash:crypto.randomBytes(24).toString('hex'),role:'owner',status:'disabled',emailVerified:false,memberships:[{hotel:hotel._id,branches:[branch._id],role:'owner'}]});
  await D.Subscription.create({hotel:hotel._id,plan:'professional',status:'active',commissionRate:0,history:[{plan:'professional',rate:0,at:now}]});
  demo=await D.DemoEnvironment.create({businessName:name,businessType,city:city||'',token,tokenHash:sha(token),hotel:hotel._id,branch:branch._id,ownerUser:owner._id,plan:'professional',branding,generationSeed:seed,status:'active',createdBy:createdBy||undefined,expiresAt:exp,lastActivityAt:now,counts:{}});
  const summary=await demoData.generate({hotel,branch,demoId:demo._id,name,type:businessType,city:city||'',seed,ownerUser:owner._id});
  await D.Hotel.updateOne({_id:hotel._id},{$set:{phone:summary.phone,address:summary.address}});
  demo.counts={rooms:summary.rooms,roomTypes:summary.roomTypes,reservations:summary.reservations,payments:summary.payments,guests:summary.guests,staff:summary.staff,logs:summary.logs};
  const snap=await takeSnapshot(demo,hotel._id);
  await D.DemoEnvironment.updateOne({_id:demo._id},{snapshot:snap});
  flag.remember(hotel._id);
  demo=await D.DemoEnvironment.findById(demo._id);
  return {demo:view(demo),summary:{rooms:summary.rooms,reservations:summary.reservations,roomTypes:summary.roomTypes,payments:summary.payments,guests:summary.guests,staff:summary.staff,days:Math.max(1,Math.round((exp-now)/DAY))}}
 }catch(e){
  // generation failed: remove every partial record so no half-built demo stays behind
  console.error('demo create failed:',e);
  try{if(demo)await exports.purge(demo);else if(hotel){await D.Hotel.deleteOne({_id:hotel._id});await D.User.deleteMany({'memberships.hotel':hotel._id})}}catch{}
  throw e instanceof Error&&e.status?e:fail(500,'The demo could not be created. Nothing was saved. Please try again.');
 }};

// ---------- demo booking + simulated payment (shared by the booking website and the WhatsApp simulator) ----------
async function createDemoBooking({demo,hotelId,roomType,checkIn,checkOut,adults=1,qty=1,guest,source='online',channel='demo'}){
 const h=await D.Hotel.findById(hotelId);if(!h)throw fail(404,'Demo not found');
 const t=await D.RoomType.findOne({_id:roomType,hotel:hotelId,active:true});if(!t)throw fail(404,'Room not found');
 if(checkOut<=checkIn)throw fail(400,'Check-out must be after check-in');
 if(adults>t.capacity*qty)throw fail(400,'Too many guests for this room');
 const {plan}=await bill.entitlements(hotelId);
 const k=await pricing.quote({hotel:h,plan,type:t,checkIn,checkOut,qty});
 const today=utc(new Date());if(checkIn<add(today,-1))throw fail(400,'Choose a date from today onwards');
 if(checkOut>add(today,366))throw fail(400,'Those dates are too far ahead');
 try{await inv.reserve(t._id,checkIn,checkOut,qty)}catch(e){throw e.message==='SOLD_OUT'?fail(409,'Sorry, that room is not available for those dates. Please choose other dates or another room.'):e}
 let r;
 try{
  const ref='KK-'+hex(4).toUpperCase(),mt=hex(24);
  r=await D.Reservation.create({hotel:h._id,branch:t.branch,roomType:t._id,guest,checkIn,checkOut,adults,qty,accommodation:k.accommodation,tax:k.tax,discount:0,total:k.total,deposit:k.deposit,paid:k.total,currency:'NGN',source,channel,status:'confirmed',paymentStatus:'paid',reference:ref,manageToken:mt,commissionRate:0,notes:'Demo booking (simulated payment)'});
  await D.Hold.create({hotel:h._id,branch:t.branch,roomType:t._id,checkIn,checkOut,qty,expiresAt:new Date('2999-01-01'),status:'converted',reservation:r._id});
  await inv.assignRooms(r);
  const p=await D.Payment.create({hotel:h._id,branch:t.branch,reservation:r._id,amount:k.total,currency:'NGN',source:'manual_external',method:'card',kind:'booking',reference:'DEMO-PAY-'+hex(6).toUpperCase(),status:'success',verified:true,note:'Simulated payment (demo)',recordedBy:demo.ownerUser});
  await D.Notification.create({hotel:h._id,reservation:r._id,channel:'inapp',kind:'booking',title:`New paid booking from ${guest.name}`,subject:'New booking',body:`${t.name} · ${k.nights} night${k.nights>1?'s':''} · ₦${Number(k.total).toLocaleString('en-NG')} paid (simulated)`,link:'/dashboard/reservations',status:'delivered',read:false});
  await D.Audit.create({user:demo.ownerUser,hotel:h._id,action:'reservation.created',entity:'Reservation',entityId:r._id,detail:{reference:ref,source,channel}});
  await D.Audit.create({user:demo.ownerUser,hotel:h._id,action:'payment.manual',entity:'Payment',entityId:p._id,detail:{amount:k.total,simulated:true}});
  await D.Audit.create({user:demo.ownerUser,hotel:h._id,action:'receipt.generated',entity:'Payment',entityId:p._id,detail:{reference:p.reference}});
  return {reservation:r,payment:p,quote:k,type:t}
 }catch(e){await inv.release(t._id,inv.nightsOf(checkIn,checkOut),qty).catch(()=>{});if(r)await D.Reservation.deleteOne({_id:r._id}).catch(()=>{});throw e}}

// ---------- mounting ----------
// The demo API (see demoRoutes.js) and the admin management API (see demoAdmin.js) are mounted on the shared app.
exports.mount=ctx=>{const {api,admin,wrap,parse}=ctx;
 api.use('/demo/:token',buildRouter(ctx,{record,createDemoBooking,eventFor,seen,THROTTLE}));
 mountAdmin(ctx,{admin,wrap,parse,view,statusOf:exports.statusOf,labelOf,record,restoreSnapshot,purge:exports.purge,createDemo:exports.createDemo,businessNameSlug});
};
function businessNameSlug(n){return String(n||'hotel').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'hotel'}
exports.businessNameSlug=businessNameSlug;

exports.jobs=()=>{
 // Cleanup policy: disabled demos are removed after 30 days; expired demos after 90 days (converted ones are kept for records).
 cron.schedule('0 3 * * *',async()=>{
  try{const now=new Date(),old=new Date(+now-30*864e5),gone=new Date(+now-90*864e5);
   for(const d of await D.DemoEnvironment.find({$or:[{status:'disabled',disabledAt:{$lt:old}},{expiresAt:{$lt:gone},convertedCustomerId:{$exists:false}}]}).limit(200))await exports.purge(d);
   await D.DemoChat.deleteMany({updatedAt:{$lt:new Date(+now-864e5)}});await D.DemoRequest.deleteMany({at:{$lt:new Date(+now-864e5)}});
  }catch(e){console.error('demo cleanup:',e.message)}});
};
