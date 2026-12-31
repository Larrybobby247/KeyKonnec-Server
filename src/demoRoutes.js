// Demo router: every request under /api/demo/:token is checked here and then handled by the real KeyKonnec dashboard handlers.
// The token scopes each request to exactly one demo environment.
const express=require("express"),rate=require("express-rate-limit"),{z}=require("zod"),crypto=require("crypto");
const D=require("./models"),inv=require("./inventory"),pricing=require("./pricing"),bill=require("./billing"),pdf=require("./pdf"),svc=require("./bookingService"),demoData=require("./demoData");
const DAY=864e5,utc=d=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())),add=(d,n)=>new Date(+d+n*DAY),r2=n=>Math.round(n*100)/100,hex=n=>crypto.randomBytes(n).toString("hex"),sha=x=>crypto.createHash("sha256").update(String(x)).digest("hex");
const fail=(status,message)=>Object.assign(new Error(message),{status});
const esc=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
module.exports=function buildRouter(ctx,S){
 const {record,createDemoBooking,eventFor,seen,THROTTLE}=S;
 const r=express.Router({mergeParams:true}),wrap=ctx.wrap,parse=ctx.parse;
 const tokenOf=q=>{const m=/^\/api\/demo\/([^/?#]+)/.exec(q.originalUrl||'');return m?decodeURIComponent(m[1]):''};
 const demoAuth=wrap(async(q,s,n)=>{
  if(q.demo)return n();
  const d=await D.DemoEnvironment.findOne({tokenHash:sha(tokenOf(q))});
  if(!d)return s.status(404).json({error:'This demo link is not valid.'});
  if(d.status==='disabled')return s.status(403).json({error:'demo_disabled'});
  if(d.expiresAt&&d.expiresAt<=new Date())return s.status(410).json({error:'demo_expired'});
  const [u,branches]=await Promise.all([D.User.findById(d.ownerUser),D.Branch.find({hotel:d.hotel}).select('_id').lean()]);
  if(!u||!branches.length)return s.status(404).json({error:'This demo link is not valid.'});
  u.status='disabled';u.memberships=[{hotel:d.hotel,branches:branches.map(b=>b._id),role:'owner'}];// never a real login: the demo user stays disabled in the database
  q.demo=d;q.demoToken=d.token;q.hotelId=String(d.hotel);q.user=u;q.role='owner';
  const rel=(q.originalUrl||'').replace(/^\/api\/demo\/[^/?#]+/,'').split('?')[0].replace(/^\/+|\/+$/g,''),method=q.method;
  // visits: one open per visitor per demo per 45 minutes (a hashed, in-memory key; the IP address is never stored)
  const ip=String(q.ip||'');const key=`${d._id}|${sha(ip).slice(0,12)}`;
  const ev=eventFor(method,rel);
  if(ev&&ev!=='whatsapp_message'){const last=seen.get(key+'|'+ev)||0,now=Date.now();
   if(now-last>(ev==='booking_site_opened'||rel==='me/access'?45*60000:THROTTLE)){seen.set(key+'|'+ev,now);if(seen.size>20000)seen.clear();
    if(method==='GET'){record(d,ev);D.DemoEnvironment.updateOne({_id:d._id},{lastActivityAt:new Date()}).catch(()=>{})}
    else q.res.on('finish',()=>{if(q.res.statusCode<400)record(d,ev)})}}
  if(rel==='me/access'&&!seen.has(key+'|opened')){seen.set(key+'|opened',Date.now());q.res.on('finish',()=>{if(q.res.statusCode<400)record(d,'demo_opened')})}
  if(method==='POST'&&rel==='site/chat'){const lk=key+'|wa';if(Date.now()-(seen.get(lk)||0)>10*60000){seen.set(lk,Date.now());record(d,'whatsapp_opened')}}
  if(rel==='site/book')q.res.on('finish',()=>{if(q.res.statusCode<400)record(d,'simulated_payment_completed')});
  n()});
 r.use(demoAuth);
 // things a demo must never reach: production onboarding, real payments, payouts, domains, uploads, WhatsApp automation, real hotel public routes
 const no=(q,s)=>s.status(403).json({error:'This action is disabled in the demo environment.'});
 r.use('/public',no);r.use('/ical',no);
 r.use('/subscriptions',(q,s,n)=>q.method==='GET'?n():s.status(403).json({error:'Plan changes are disabled in the demo environment.'}));
 r.use('/payout-account',no);r.use('/banks',no);r.use('/ical-feeds',no);r.use('/ical-info',no);r.use('/uploads',no);
 r.post('/payments/:id/recheck',no);r.post('/hotel/domain',no);r.post('/hotel/domain/verify',no);r.delete('/hotel/domain',no);
 r.use('/staff',(q,s,n)=>q.method==='GET'||q.method==='HEAD'?n():s.status(403).json({error:'Staff changes are disabled in the demo environment.'}));
 r.use('/whatsapp',(q,s)=>s.status(404).json({error:'Use the WhatsApp Simulator in this demo.'}));
 r.use('/admin',no);r.use('/auth',no);
 const dctx={...ctx,api:r,auth:demoAuth,admin:[no]};// platform admin routes are never reachable through a demo

 // ===== demo session + public guest website =====
 r.get('/session',wrap(async(q,s)=>{const h=await D.Hotel.findById(q.hotelId).lean(),d=q.demo;
  s.json({businessName:d.businessName,businessType:d.businessType,city:d.city,branding:d.branding,status:'active',expiresAt:d.expiresAt,demoId:d._id,hotelName:h.name,hotelLogo:h.logo||'',dashboardPath:`/demo/${q.demoToken}`,bookingPath:`/demo/${q.demoToken}/book`,simulatorPath:`/demo/${q.demoToken}/whatsapp`})}));
 const sitePlan=async q=>(await bill.entitlements(q.hotelId)).plan;
 r.get('/site',wrap(async(q,s)=>{const h=await D.Hotel.findById(q.hotelId).lean();if(!h)return s.sendStatus(404);const P=await sitePlan(q);
  const types0=await D.RoomType.find({hotel:q.hotelId,active:true}).select('-hotel');
  const sale=await D.Room.aggregate([{$match:{roomType:{$in:types0.map(t=>t._id)},active:true,status:{$nin:['maintenance','out_of_service','cleaning']}}},{$group:{_id:'$roomType',n:{$sum:1}}}]);
  const types=types0.map(t=>({...t.toObject(),forSale:(sale.find(x=>String(x._id)===String(t._id))||{}).n||0})),w=h.website||{};
  s.json({site:w.published||{},hotel:{slug:h.slug,name:h.name,phone:h.phone,address:h.address,policies:h.policies||{},taxPercent:h.taxPercent||0,online:false,logo:h.logo||'',gallery:[],deposit:100,whatsapp:false,widget:false,isDemo:true,onlinePayments:P.features.includes('online_payments')},types,branches:[],offers:[]})}));
 r.get('/site/availability',wrap(async(q,s)=>{const {checkIn,checkOut}=parse(z.object({checkIn:z.coerce.date(),checkOut:z.coerce.date()}),q.query);const h=await D.Hotel.findById(q.hotelId),ent={plan:await sitePlan(q)};
  s.json(await svc.listAvailability({h,ent,checkIn,checkOut}))}));
 r.get('/site/quote',wrap(async(q,s)=>{const b=parse(z.object({roomType:z.string(),checkIn:z.coerce.date(),checkOut:z.coerce.date(),qty:z.coerce.number().int().min(1).max(5).default(1),promo:z.string().optional()}),q.query);
  const h=await D.Hotel.findById(q.hotelId),t=await D.RoomType.findOne({_id:b.roomType,hotel:q.hotelId,active:true});if(!t)return s.sendStatus(404);
  const k=await pricing.quote({hotel:h,plan:await sitePlan(q),type:t,...b});s.json({...k,left:await inv.freeRooms(t._id,b.checkIn,b.checkOut)})}));
 r.post('/site/book',rate({windowMs:60000,limit:20}),wrap(async(q,s)=>{
  const b=parse(z.object({idempotencyKey:z.string().max(80).optional(),roomType:z.string(),checkIn:z.coerce.date(),checkOut:z.coerce.date(),adults:z.number().int().min(1).max(10),qty:z.number().int().min(1).max(5).default(1),guest:z.object({name:z.string().min(2).max(80),email:z.string().email(),phone:z.string().min(7).max(20)})}),q.body);
  let reqDoc=null;
  if(b.idempotencyKey){try{reqDoc=await D.DemoRequest.create({demo:q.demo._id,key:b.idempotencyKey,status:'processing'})}catch(e){if(e.code!==11000)throw e;
   const old=await D.DemoRequest.findOne({demo:q.demo._id,key:b.idempotencyKey});if(old&&old.status==='done'&&old.response)return s.status(201).json(old.response);return s.status(409).json({error:'This booking is already being processed. Please wait a moment.'})}}
  try{
   const out=await createDemoBooking({demo:q.demo,hotelId:q.hotelId,roomType:b.roomType,checkIn:b.checkIn,checkOut:b.checkOut,adults:b.adults,qty:b.qty,guest:{name:b.guest.name.trim(),email:b.guest.email.toLowerCase(),phone:b.guest.phone.trim()},source:'online',channel:'demo'});
   const res={reference:out.reservation.reference,token:out.reservation.manageToken,status:'confirmed',message:'Simulated payment successful. Your booking is confirmed.',total:out.quote.total,paid:out.quote.total,nights:out.quote.nights,receiptPath:`/demo/${q.demoToken}/book/confirmation/${out.reservation.reference}?token=${out.reservation.manageToken}`};
   if(reqDoc)await D.DemoRequest.updateOne({_id:reqDoc._id},{status:'done',response:res});
   s.status(201).json(res)
  }catch(e){if(reqDoc)await D.DemoRequest.deleteOne({_id:reqDoc._id});throw e}}));
 r.get('/site/booking/:ref',wrap(async(q,s)=>{const r=await D.Reservation.findOne({reference:q.params.ref,manageToken:String(q.query.token||''),hotel:q.hotelId});if(!r)return s.sendStatus(404);
  const x=r.toObject();delete x.manageToken;x.canResume=false;x.holdExpiresAt=null;
  x.hotel=(({slug,name,phone,address,policies})=>({slug,name,phone,address,policies}))(await D.Hotel.findById(q.hotelId).lean());
  x.roomType=await D.RoomType.findById(r.roomType).select('name category bedType beds capacity').lean();x.rooms=await D.Room.find({_id:{$in:r.assignedRooms||[]}}).select('number').sort({number:1}).lean();x.isDemo=true;s.json(x)}));
 r.get('/site/booking/:ref/receipt',rate({windowMs:60000,limit:30}),wrap(async(q,s)=>{const r=await D.Reservation.findOne({reference:q.params.ref,manageToken:String(q.query.token||''),hotel:q.hotelId});if(!r)return s.sendStatus(404);
  const p=await D.Payment.findOne({reservation:r._id,status:'success'}).sort({createdAt:-1});if(!p)return s.status(404).json({error:'No payment yet'});
  pdf.receipt(s,{hotel:await D.Hotel.findById(q.hotelId),r,p,type:await D.RoomType.findById(r.roomType).lean(),rooms:await D.Room.find({_id:{$in:r.assignedRooms||[]}}).select('number').sort({number:1}).lean(),inline:true})}));
 r.post('/site/lookup',rate({windowMs:60000,limit:20}),wrap(async(q,s)=>{const b=parse(z.object({reference:z.string().max(30),email:z.string().email()}),q.body);
  const r=await D.Reservation.findOne({hotel:q.hotelId,reference:b.reference.trim().toUpperCase(),'guest.email':new RegExp('^'+esc(b.email.trim())+'$','i')});r?s.json({reference:r.reference,token:r.manageToken}):s.status(404).json({error:'We could not find a booking with those details.'})}));
 r.post('/site/enquiry',rate({windowMs:60000,limit:20}),wrap(async(q,s)=>{s.status(201).json({link:`${process.env.CLIENT_URL||''}/demo/${q.demoToken}/whatsapp`})}));
 // ===== WhatsApp simulator: uses this demo's real rooms and availability, and saves a real demo reservation =====
 r.post('/site/chat',rate({windowMs:60000,limit:60}),wrap(async(q,s)=>{
  const b=parse(z.object({session:z.string().max(80).optional(),message:z.string().min(1).max(500)}),q.body);
  const d=q.demo,token=q.demoToken,h=await D.Hotel.findById(q.hotelId),plan=await sitePlan(q),apt=d.businessType!=='hotel';
  const today=utc(new Date());
  let c=b.session?await D.DemoChat.findOne({session:b.session,demo:d._id}):null;
  let state=c?{step:c.step||'start',data:c.data||{}}:{step:'start',data:{}};
  const msgs=[],say=(text,o)=>msgs.push({text,...(o||{})}),fmtD=x=>new Date(x).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
  const avail=async()=>{const ci=state.data.ci||add(today,1),co=add(ci,state.data.nights||2),types=await D.RoomType.find({hotel:q.hotelId,active:true}).sort({price:1}),out=[];for(const t of types){const left=await inv.freeRooms(t._id,ci,co);if(left>0)out.push({id:String(t._id),name:t.name,price:t.price,left})}return out};
  const offer=async(words)=>{state.data={};const o=await avail();if(!o.length){say('There are no rooms free for those dates. Please try other dates or talk to a person.');state.step='start';state.data.quick=['Check availability','Room prices','Talk to a person'];return}
   const ci=add(today,1),co=add(ci,2);state.data={ci:+ci,co:+co,options:o};state.step='choose_room';
   say((words||`Welcome to ${d.businessName}.`)+` Here are our available ${apt?'apartments':'rooms'} for ${fmtD(ci)} to ${fmtD(co)}:\n`+o.map((x,i)=>`${i+1}. ${x.name} — ₦${x.price.toLocaleString('en-NG')} per night`).join('\n')+'\n\nWhich room would you like to book?',{quick:o.map(x=>x.name)})};
  const text=b.message.trim(),low=text.toLowerCase();
  try{
   if(/person|human|agent|staff|reception|talk to/.test(low)&&state.step!=='name'&&state.step!=='phone'&&state.step!=='email'){
    say('Of course. I have flagged this chat for the team at '+d.businessName+'. In this demo a member of staff cannot join, but the front desk would normally reply here within a few minutes. You can keep booking with me or say "Start over".',{quick:['Start over'],handover:true});state.step='human';state.data={}}
   else if(state.step==='human'&&/start|book|menu|menu/.test(low)){state.step='start';await offer()}
   else if(state.step==='start'||state.step==='human'||/^(hi|hello|hey|good (morning|afternoon|evening)|start over|menu)$/.test(low)){
    if(/price|cost|rate|how much/.test(low)){const types=await D.RoomType.find({hotel:q.hotelId,active:true}).sort({price:1});state.data={quick:['Check availability',...types.map(t=>t.name)]};state.step='start';
     say(`Our nightly ${apt?'apartment':'room'} rates at ${d.businessName}:\n`+types.map((t,i)=>`${i+1}. ${t.name} — ₦${t.price.toLocaleString('en-NG')}`).join('\n')+'\n\nTell me a room name to check availability.')}
    else await offer(`Welcome to ${d.businessName}.`)}
   else if(state.step==='choose_room'){
    const opts=state.data.options||[];let pick=null;const n=/^(\d+)$/.exec(text);if(n)pick=opts[Number(n[1])-1];if(!pick)pick=opts.find(x=>low.includes(x.name.toLowerCase().split(' ')[0])&&x.name.toLowerCase().split(' ').every(w=>low.includes(w.split('(')[0])))||opts.find(x=>x.name.toLowerCase()===low)||opts.find(x=>low.includes(x.name.toLowerCase().replace(/ (room|apartment)$/,'')));
    if(!pick){say('Please choose one of the options below, or type the room name.',{quick:opts.map(x=>x.name)})}
    else{state.data.type=pick.id;state.data.price=pick.price;state.step='nights';say(`Great choice: ${pick.name} at ₦${pick.price.toLocaleString('en-NG')} per night. How many nights would you like to stay?`,{quick:['1 night','2 nights','3 nights','4 nights','5 nights']})}}
   else if(state.step==='nights'){
    const m=/(\d+)/.exec(text),n=m?Math.min(30,Math.max(1,+m[1])):0;
    if(!n){say('How many nights would you like to stay?',{quick:['1 night','2 nights','3 nights']})}
    else{const t=await D.RoomType.findOne({_id:state.data.type,hotel:q.hotelId});const ci=add(today,1),co=add(ci,n),left=t?await inv.freeRooms(t._id,ci,co):0;
     if(!t||left<1){say(`Sorry, ${t?t.name:'that room'} is fully booked for ${fmtD(ci)} to ${fmtD(co)}. Let me show what else is free.`);await offer(`Here is what is available at ${d.businessName}.`)}
     else{const total=r2(t.price*n);state.data={...state.data,ci:+ci,co:+co,nights:n,total};state.step='confirm';say(`Your total is ₦${total.toLocaleString('en-NG')} for ${n} night${n>1?'s':''} (${fmtD(ci)} to ${fmtD(co)}).\n\nThis is a WhatsApp demonstration. Payment is simulated and no real money is charged.\n\nWould you like to confirm your booking?`,{quick:['Confirm booking','Cancel']})}}}
   else if(state.step==='confirm'){
    if(/cancel|no|stop/.test(low)&&!/confirm/.test(low)){say('No problem, I have cancelled this booking. Say "Hi" to start again.',{quick:['Check availability','Room prices','Talk to a person']});state.step='start';state.data={quick:['Check availability','Room prices','Talk to a person']}}
    else if(/confirm|yes|book|ok|proceed/.test(low)){state.data.guest={};state.step='name';say('Wonderful. What is your full name?')}
    else say('Please confirm your booking or cancel.',{quick:['Confirm booking','Cancel']})}
   else if(state.step==='name'){if(text.length<2){say('Please enter your full name.')}else{state.data.guest={name:text};state.step='phone';say(`Thank you, ${text.split(' ')[0]}. What is your phone number?`)}}
   else if(state.step==='phone'){const p=text.replace(/[^\d+]/g,'');if(p.replace(/\D/g,'').length<7){say('Please enter a valid phone number (at least 7 digits).')}else{state.data.guest.phone=p;state.step='email';say('Which email should we send the receipt to? Type "Skip" if you do not want to give one.')}}
   else if(state.step==='email'){
    let email=null;if(!/^skip$|^no$|^none$/.test(low)){if(!/^\S+@\S+\.\S+$/.test(text)){say('That email does not look right. Type a valid email or type "Skip".');return undefined}email=text.toLowerCase()}else email='guest.'+hex(3)+'@example.com';
    const guest={...state.data.guest,email};const t=await D.RoomType.findById(state.data.type);
    const out=await createDemoBooking({demo:d,hotelId:q.hotelId,roomType:state.data.type,checkIn:new Date(state.data.ci),checkOut:new Date(state.data.co),adults:Math.min(t.capacity,2),qty:1,guest,source:'whatsapp',channel:'demo_whatsapp'});
    await record(d,'whatsapp_booking_created',{reference:out.reservation.reference});await record(d,'reservation_created',{reference:out.reservation.reference,via:'whatsapp'});await record(d,'simulated_payment_completed',{reference:out.reservation.reference});
    const receiptPath=`/demo/${token}/book/confirmation/${out.reservation.reference}?token=${out.reservation.manageToken}`;
    say(`You are booked! 🎉\n\n${d.businessName} — Booking Confirmation\nReference: ${out.reservation.reference}\nRoom: ${t.name}\nStay: ${fmtD(out.reservation.checkIn)} to ${fmtD(out.reservation.checkOut)} (${out.quote.nights} night${out.quote.nights>1?'s':''})\nTotal paid: ₦${out.quote.total.toLocaleString('en-NG')} (simulated payment)\n\nA sample receipt has been generated and the booking now shows in the hotel dashboard.`,{receiptPath,quick:['View receipt','Book another room','Talk to a person']});
    state.step='start';state.data={quick:['Check availability','Room prices','Talk to a person']}}
   else{state.step='start';await offer()}
  }catch(e){if(e.status===409||e.status===400){say(e.message+' Say "Hi" to see what is available.',{quick:['Check availability','Room prices','Talk to a person']});state.step='start';state.data={quick:['Check availability','Room prices','Talk to a person']}}else throw e}
  const sid=b.session||hex(12),now=new Date(),quick=(msgs[msgs.length-1]&&msgs[msgs.length-1].quick)||[];
  await D.DemoChat.findOneAndUpdate({session:sid},{$set:{demo:d._id,step:state.step,data:{...state.data,quick},updatedAt:now},$push:{messages:{$each:[{role:'guest',text,at:now},...msgs.map(m=>({role:'assistant',text:m.text,at:now}))],$slice:-40}}},{upsert:true});
  s.json({session:sid,replies:msgs,quick})}));

 // ===== demo dashboard helpers (same shapes as the customer API) =====
 r.get('/me/access',wrap(async(q,s)=>{const e=await bill.entitlements(q.hotelId),h=await D.Hotel.findById(q.hotelId).select('-payout.subaccountCode -icalToken -website.draft -website.published'),brs=await D.Branch.find({hotel:q.hotelId}).select('name').lean(),d=q.demo;
  const nav=require('./extra4').navFor('owner',e.plan.features).map(g=>({group:g.group,items:g.items.filter(i=>!['whatsapp','whatsapp_inbox','subscription'].includes(i.id))})).filter(g=>g.items.length);
  const wi=nav.findIndex(g=>g.group==='Management');const wa={group:'WhatsApp',items:[{id:'whatsapp',label:'WhatsApp Simulator',icon:'MessageSquare',path:'/dashboard/whatsapp-sim'}]};
  if(wi>=0)nav.splice(wi,0,wa);else nav.push(wa);
  s.json({demo:true,demoInfo:{id:d._id,businessName:d.businessName,businessType:d.businessType,branding:d.branding,expiresAt:d.expiresAt,dashboardPath:`/demo/${q.demoToken}`,bookingPath:`/demo/${q.demoToken}/book`},
   user:{id:q.user.id,name:q.user.name,email:q.user.email,role:'owner'},hotel:{id:h.id,name:h.name,slug:h.slug,phone:h.phone,address:h.address,logo:h.logo||'',totalBranches:brs.length,payoutSet:false,websiteStatus:h.website&&h.website.status,isDemo:true},
   plan:{key:e.plan.key,name:e.plan.name,price:e.plan.price,interval:e.plan.interval,features:e.plan.features,limits:{rooms:0,staff:e.plan.staff,branches:0,monthlyBookings:0}},
   subscription:{status:'active',pendingPlan:null,trialEnd:null,periodEnd:null,cancelRequestedAt:null,trialUsed:true},nav,permissions:nav.flatMap(g=>g.items.map(i=>i.id)),branches:brs})}));
 r.get('/website',wrap(async(q,s)=>{const h=await D.Hotel.findById(q.hotelId),w=h.website||{};
  s.json({status:w.status||'draft',publishedAt:w.publishedAt,urlKind:'path',url:'',path:`/demo/${q.demoToken}/book`,slug:h.slug,draft:w.draft||{},published:w.published||{},dirty:JSON.stringify(w.draft||{})!==JSON.stringify(w.published||{}),customDomain:null,domainVerified:false,domainStatus:null,isDemo:true,hotel:{name:h.name,phone:h.phone,address:h.address}})}));
 r.post('/website/publish',wrap(async(q,s)=>{const h=await D.Hotel.findById(q.hotelId),c=(h.website&&h.website.draft)||{};await D.Hotel.updateOne({_id:h._id},{$set:{'website.status':'published','website.published':c,'website.publishedAt':new Date()}});await ctx.audit(q,'website.publish','Hotel',h._id);s.json({status:'published',urlKind:'path',path:`/demo/${q.demoToken}/book`})}));
 r.post('/website/unpublish',wrap(async(q,s)=>{await D.Hotel.updateOne({_id:q.hotelId},{$set:{'website.status':'unpublished'}});await ctx.audit(q,'website.unpublish','Hotel',q.hotelId);s.json({status:'unpublished'})}));

 // ===== reuse the real KeyKonnec dashboard API for this demo hotel only =====
 require('./core').mount(dctx);require('./extra5').mount(dctx);require('./extra4').mount(dctx);require('./extra3').mount(dctx);require('./extra').mount(dctx);require('./extra2').mount(dctx);
 return r}

