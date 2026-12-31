// Demo Generator: tenant isolation, booking conflicts, simulated payments, receipts, reset, expiry and conversion.
// Run: node --test tests/demo.test.js
const {test,before,after}=require('node:test'),assert=require('node:assert'),mongoose=require('mongoose'),express=require('express'),{MongoMemoryServer}=require('mongodb-memory-server');
const D=require('../src/models'),demo=require('../src/demo'),mail=require('../src/mail');
let mongo,srv,base,adminId;
const wrap=f=>(q,s,n)=>Promise.resolve(f(q,s,n)).catch(n);
const utc=()=>{const d=new Date();return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()))};
const dstr=d=>new Date(d).toISOString().slice(0,10),add=(d,n)=>new Date(+d+n*864e5);
function makeApp(){
 const app=express();app.use(express.json({limit:'1mb'}));const api=express.Router();
 app.use('/api',(q,s,n)=>q.method==='GET'||q.get('x-requested-with')==='keykonnec'?n():s.status(403).json({error:'Blocked request'}));
 app.use('/api',api);
 const auth=(q,s,n)=>{q.user={id:adminId,role:'admin'};q.role='admin';n()};
 const admin=[auth,(q,s,n)=>q.user.role==='admin'?n():s.status(403).json({error:'Forbidden'})];
 const need=(...r)=>(q,s,n)=>r.includes(q.role)?n():s.status(403).json({error:'Forbidden'});
 const audit=(q,action,entity,entityId,detail)=>D.Audit.create({user:q.user.id,hotel:q.hotelId,action,entity,entityId,detail});
 const parse=(sch,b)=>sch.parse(b);
 demo.mount({api,auth,need,admin,audit,parse,wrap});
 app.use((e,q,s,n)=>{if(e.name==='ZodError')return s.status(400).json({error:'Invalid input',details:e.issues});if(e.status&&e.status<500)return s.status(e.status).json({error:e.message});console.error('test server error:',e);s.status(500).json({error:'Something went wrong'})});
 return app}
before(async()=>{process.env.CLIENT_URL='https://app.example.com';mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri());
 adminId=new mongoose.Types.ObjectId();await D.User.create({_id:adminId,name:'Admin',email:'admin@example.com',passwordHash:'x',role:'admin',status:'active',emailVerified:true});
 await Promise.all([D.Night.init(),D.Payment.init(),D.Reservation.init(),D.Commission.init(),D.DemoEnvironment.init(),D.DemoActivity.init(),D.DemoRequest.init(),D.DemoChat.init(),D.Room.init(),D.User.init()]);
 srv=makeApp().listen(0);base=`http://127.0.0.1:${srv.address().port}`});
after(async()=>{srv&&srv.close();await mongoose.disconnect();await mongo.stop()});
const req=async(method,path,body,headers={})=>{const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(method==='GET'?{}:{'X-Requested-With':'keykonnec'}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:'manual'});const ct=r.headers.get('content-type')||'';const data=ct.includes('json')?await r.json():await r.arrayBuffer();return {status:r.status,data,headers:r.headers}};
const create=async body=>(await req('POST','/api/admin/demos',body)).data;
const hotelOf=async d=>D.Hotel.findById((await D.DemoEnvironment.findById(d.demo.id)).hotel);

test('generate with only a business name: isolated demo hotel, realistic unique data',async()=>{
 const a=await create({businessName:'Sunshine Suites'}),b=await create({businessName:'Royal Palace Hotel'});
 assert.equal(a.demo.status,'active');assert.equal(a.demo.businessName,'Sunshine Suites');assert.ok(a.demo.token.length>30);assert.ok(a.demo.dashboardPath.includes(a.demo.token));
 assert.ok(a.summary.rooms>=10&&a.summary.rooms<=25,'10 to 25 rooms');assert.ok(a.summary.reservations>=25,'sample reservations');assert.ok(a.summary.payments>0&&a.summary.guests>5&&a.summary.staff>=3);
 assert.notEqual(a.demo.token,b.demo.token);
 const hotel=await hotelOf(a);assert.ok(hotel);assert.equal(hotel.isDemo,true);assert.equal(hotel.name,'Sunshine Suites');
 const [ra,rb]=await Promise.all([D.Room.find({hotel:hotel._id}).lean(),D.Room.find({hotel:(await D.DemoEnvironment.findById(b.demo.id)).hotel}).lean()]);
 assert.ok(ra.length>=10&&rb.length>=10);
 const [ta,tb]=await Promise.all([D.RoomType.find({hotel:hotel._id}).lean(),D.RoomType.find({hotel:(await D.DemoEnvironment.findById(b.demo.id)).hotel}).lean()]);
 assert.notDeepEqual(ta.map(t=>[t.name,t.price]),tb.map(t=>[t.name,t.price]),'different demos get different rooms and prices');
 const res=await D.Reservation.find({hotel:hotel._id}).lean(),pays=await D.Payment.find({hotel:hotel._id}).lean();
 const sum=pays.filter(p=>p.status==='success').reduce((t,p)=>t+p.amount,0),paid=res.reduce((t,r)=>t+r.paid,0);assert.equal(sum,paid,'revenue matches the payment records');
 for(const r of res){if(r.paid>0){const ps=await D.Payment.find({reservation:r._id,status:'success'}).lean();assert.equal(ps.reduce((t,p)=>t+p.amount,0),r.paid,'each booking paid = its payments')}}
 // no overlapping confirmed stays on the same physical room
 const live=res.filter(r=>['confirmed','checked_in'].includes(r.status)&&r.assignedRooms&&r.assignedRooms.length);
 for(const r of live)assert.ok(r.assignedRooms.length===r.qty);
 for(const r1 of live)for(const r2 of live)if(String(r1._id)!==String(r2._id))for(const id of r1.assignedRooms){if(r2.assignedRooms.map(String).includes(String(id)))assert.ok(!(r1.checkIn<r2.checkOut&&r1.checkOut>r2.checkIn),'assigned rooms never overlap')}
 assert.equal(await D.DemoEnvironment.countDocuments({convertedCustomerId:a.demo.id}),0);
 // shopfront is published with the hotel name
 const site=await req('GET',`/api/demo/${a.demo.token}/site`);assert.equal(site.status,200);assert.equal(site.data.hotel.name,'Sunshine Suites');assert.ok(site.data.site.hero.title.includes('Sunshine Suites'));assert.ok(site.data.types.length>=3);assert.equal(site.data.hotel.online,false);
});

test('tokens are required and scope every request to one demo',async()=>{
 const a=await create({businessName:'Sunshine Suites'}),b=await create({businessName:'Ocean View Apartments',businessType:'shortlet'});
 assert.equal((await req('GET','/api/demo/not-a-real-token/hotel')).status,404);
 const hb=await hotelOf(b),rb=await D.Reservation.findOne({hotel:hb._id});
 // demo B's reservation cannot be read through demo A's token
 const x=await req('GET',`/api/demo/${a.demo.token}/reservations/${rb._id}`);assert.equal(x.status,404);
 // dashboard APIs work for the demo's own hotel only
 const own=await req('GET',`/api/demo/${a.demo.token}/reservations?limit=1`);assert.equal(own.status,200);
 assert.ok(own.data.items.every(i=>String(i.hotel)===String(hb._id)===false),'demo A sees only its own reservations');
 const ha=await hotelOf(a);
 assert.ok(own.data.items.every(i=>String(i.hotel)===String(ha._id)));
 // production surfaces are blocked
 for(const [m,p,body] of [['GET',`/api/demo/${a.demo.token}/admin/hotels`],['POST',`/api/demo/${a.demo.token}/subscriptions/checkout`,{plan:'growth'}],['GET',`/api/demo/${a.demo.token}/payout-account`],['POST',`/api/demo/${a.demo.token}/payout-account/resolve`,{bankCode:'058',accountNumber:'0123456789'}],['GET',`/api/demo/${a.demo.token}/uploads/sign`],['POST',`/api/demo/${a.demo.token}/public/${hb.slug}/book`,{}],['GET',`/api/demo/${a.demo.token}/ical/abc/def.ics`],['GET',`/api/demo/${a.demo.token}/whatsapp/status`],['POST',`/api/demo/${a.demo.token}/staff`,{name:'X',email:'x@example.com',role:'manager',branches:[]}]]){
  const r=await req(m,p,body);assert.ok([403,404].includes(r.status),`${m} ${p} must be blocked (got ${r.status})`)}
 // demo users cannot log in (disabled in the database) and the demo link cannot reach another demo's hotel
 const d=await D.DemoEnvironment.findById(a.demo.id);const du=await D.User.findById(d.ownerUser);assert.equal(du.status,'disabled');
 // the real-hotel booking route does not accept a demo hotel slug
 assert.equal((await req('GET',`/api/public/${ha.slug}`)).status,404);
});

test('simulated booking: availability, price, idempotency, receipt PDF, dashboard and analytics update',async()=>{
 const a=await create({businessName:'Sunshine Suites'}),tok=a.demo.token,ci=add(utc(),70),co=add(ci,2),qs=`checkIn=${dstr(ci)}&checkOut=${dstr(co)}`;
 const site=(await req('GET',`/api/demo/${tok}/site`)).data,t=site.types.find(x=>x.forSale>=1);
 const av=(await req('GET',`/api/demo/${tok}/site/availability?${qs}`)).data;const mine=av.find(x=>x.id===t._id);assert.ok(mine&&mine.available>=1,'availability from the real inventory');
 const before=(await req('GET',`/api/demo/${tok}/reports/dashboard?days=7`)).data;
 const body={idempotencyKey:'test-key-1',roomType:t._id,checkIn:dstr(ci),checkOut:dstr(co),adults:2,qty:1,guest:{name:'Daniel James',email:'daniel.james@example.com',phone:'08031234567'}};
 const r1=await req('POST',`/api/demo/${tok}/site/book`,body);assert.equal(r1.status,201);assert.equal(r1.data.status,'confirmed');assert.equal(r1.data.total,t.price*2);assert.equal(r1.data.paid,t.price*2);assert.ok(r1.data.receiptPath.includes('/confirmation/'));
 // clicking again with the same key returns the same booking and creates nothing new
 const r2=await req('POST',`/api/demo/${tok}/site/book`,body);assert.equal(r2.status,201);assert.equal(r2.data.reference,r1.data.reference);
 const h=await hotelOf(a);
 const rv=await D.Reservation.findOne({hotel:h._id,reference:r1.data.reference});assert.equal(rv.status,'confirmed');assert.equal(rv.paid,t.price*2);assert.equal(rv.paymentStatus,'paid');
 const pays=await D.Payment.find({hotel:h._id,reservation:rv._id}).lean();assert.equal(pays.length,1);assert.equal(pays[0].amount,t.price*2);assert.equal(pays[0].status,'success');assert.equal(pays[0].note,'Simulated payment (demo)');
 // the booking shows in the dashboard list and the guest exists
 const list=(await req('GET',`/api/demo/${tok}/reservations?q=Daniel`)).data;assert.ok(list.items.some(i=>i.reference===r1.data.reference));
 const guests=(await req('GET',`/api/demo/${tok}/guests?q=Daniel`)).data;assert.ok(guests.some(g=>g._id==='daniel.james@example.com'&&g.spent>=t.price*2));
 // analytics update from the new payment (today's revenue rises by the booking total)
 const after=(await req('GET',`/api/demo/${tok}/reports/dashboard?days=7`)).data;
 const today=dstr(utc());const rev0=(before.series.revenue.find(x=>x.d===today)||{v:0}).v,rev1=(after.series.revenue.find(x=>x.d===today)||{v:0}).v;assert.equal(rev1-rev0,t.price*2);
 // receipt: viewable by the guest, downloadable as a demo PDF, and present in the dashboard
 const pdf=await req('GET',`/api/demo/${tok}/site/booking/${r1.data.reference}/receipt?token=${r1.data.token}`);assert.equal(pdf.status,200);assert.ok((pdf.headers.get('content-type')||'').includes('pdf'));const bytes=Buffer.from(pdf.data);assert.equal(bytes.slice(0,4).toString(),'%PDF');
 const dashPdf=await req('GET',`/api/demo/${tok}/payments/${pays[0]._id}/receipt`);assert.equal(dashPdf.status,200);assert.equal(Buffer.from(dashPdf.data).slice(0,4).toString(),'%PDF');
 // an unpaid outstanding balance can be recorded against an existing demo reservation (simulated manual payment)
 const pend=await D.Reservation.findOne({hotel:h._id,status:'confirmed',paid:0,checkIn:{$gt:new Date()}});
 if(pend){const amt=Math.min(5000,pend.total);const mp=await req('POST',`/api/demo/${tok}/reservations/${pend._id}/manual-payments`,{amount:amt,method:'cash'});assert.equal(mp.status,201);assert.equal(mp.data.reservation.paid,amt)}
 // Excel downloads use demo data only (plan includes excel_reports)
 const xl=await req('GET',`/api/demo/${tok}/reports/sales.xlsx`);assert.equal(xl.status,200);assert.ok((xl.headers.get('content-type')||'').includes('spreadsheetml'));assert.equal(Buffer.from(xl.data).slice(0,2).toString(),'PK');
});

test('overbooking is prevented: the last demo room cannot be sold twice',async()=>{
 const a=await create({businessName:'Overbook Test Hotel'}),tok=a.demo.token,ci=add(utc(),80),co=add(ci,2),qs=`checkIn=${dstr(ci)}&checkOut=${dstr(co)}`;
 const site=(await req('GET',`/api/demo/${tok}/site`)).data,t=site.types.sort((x,y)=>x.forSale-y.forSale)[0];
 for(let i=0;i<t.forSale;i++){const r=await req('POST',`/api/demo/${tok}/site/book`,{roomType:t._id,checkIn:dstr(ci),checkOut:dstr(co),adults:1,qty:1,guest:{name:'Guest '+i,email:`g${i}@example.com`,phone:'0803000000'+i}});assert.equal(r.status,201,`room ${i+1} of ${t.forSale}`)}
 const extra=await req('POST',`/api/demo/${tok}/site/book`,{roomType:t._id,checkIn:dstr(ci),checkOut:dstr(co),adults:1,qty:1,guest:{name:'Late Guest',email:'late@example.com',phone:'08039999999'}});assert.equal(extra.status,409);
 const av=(await req('GET',`/api/demo/${tok}/site/availability?${qs}`)).data.find(x=>x.id===t._id);assert.equal(av.available,0);
});

test('WhatsApp simulator uses real demo rooms and saves the booking to the dashboard',async()=>{
 const a=await create({businessName:'Chat Test Suites'}),tok=a.demo.token;
 const send=async(session,message)=>{const r=await req('POST',`/api/demo/${tok}/site/chat`,{session,message});assert.equal(r.status,200,JSON.stringify(r.data));return r.data};
 let x=await send(undefined,'Hello, do you have a room available tomorrow?');
 assert.ok(x.session);assert.ok(x.replies[0].text.includes('Chat Test Suites'));assert.ok(x.quick.length>0,'room options come from the demo');
 const roomName=x.quick[0];x=await send(x.session,roomName);assert.match(x.replies[0].text,/How many nights/);
 x=await send(x.session,'2 nights');assert.match(x.replies[0].text,/total/i);assert.match(x.replies[0].text,/simulated/i);
 x=await send(x.session,'Confirm booking');assert.match(x.replies[0].text,/full name/i);
 x=await send(x.session,'Daniel James');assert.match(x.replies[0].text,/phone/i);
 x=await send(x.session,'08031234567');assert.match(x.replies[0].text,/email/i);
 x=await send(x.session,'Skip');assert.match(x.replies[0].text,/booked/i);assert.ok(x.replies[0].receiptPath,'receipt link');
 const h=await hotelOf(a);
 const r=await D.Reservation.findOne({hotel:h._id,channel:'demo_whatsapp'}).sort({createdAt:-1});assert.ok(r);assert.equal(r.status,'confirmed');assert.equal(r.paymentStatus,'paid');assert.equal(r.guest.name,'Daniel James');
 const list=(await req('GET',`/api/demo/${tok}/reservations?q=Daniel`)).data;assert.ok(list.items.some(i=>i.reference===r.reference));
 // human handover is labelled as a simulation
 const hx=await send(undefined,'Talk to a person');assert.match(hx.replies[0].text,/demo/i);
});

test('demo activity is tracked without personal details',async()=>{
 const a=await create({businessName:'Tracking Hotel'}),tok=a.demo.token;
 await req('GET',`/api/demo/${tok}/me/access`);await req('GET',`/api/demo/${tok}/reports/dashboard?days=7`);await req('GET',`/api/demo/${tok}/site`);
 const d=(await req('GET',`/api/admin/demos/${a.demo.id}`)).data;
 assert.ok(d.demo.visits>=2,'dashboard open and booking site open count as visits');
 const types=d.activity.map(x=>x.type);assert.ok(types.includes('demo_opened'));assert.ok(types.includes('report_viewed'));assert.ok(types.includes('booking_site_opened'));
 const list=(await req('GET','/api/admin/demos?q=Tracking')).data;assert.equal(list.total,1);assert.equal(list.items[0].businessName,'Tracking Hotel');
 const stats=(await req('GET','/api/admin/demos/stats')).data;assert.ok(stats.total>=6&&stats.visits>=2);
});

test('reset restores the original data and keeps the name, branding and link',async()=>{
 const a=await create({businessName:'Reset Hotel',brandColour:'#1C5D57'}),tok=a.demo.token,h=await hotelOf(a);
 const before=await D.Reservation.countDocuments({hotel:h._id}),payBefore=await D.Payment.countDocuments({hotel:h._id});
 const ci=add(utc(),75),co=add(ci,1),site=(await req('GET',`/api/demo/${tok}/site`)).data,t=site.types[0];
 const bk=await req('POST',`/api/demo/${tok}/site/book`,{roomType:t._id,checkIn:dstr(ci),checkOut:dstr(co),adults:1,qty:1,guest:{name:'Temp Guest',email:'temp@example.com',phone:'08030001111'}});assert.equal(bk.status,201);
 assert.equal(await D.Reservation.countDocuments({hotel:h._id}),before+1);
 const r=await req('POST',`/api/admin/demos/${a.demo.id}/reset`);assert.equal(r.status,200);assert.equal(r.data.demo.businessName,'Reset Hotel');assert.equal(r.data.demo.token,tok);assert.deepEqual(r.data.demo.branding.colour,'#1C5D57');
 assert.equal(await D.Reservation.countDocuments({hotel:h._id}),before);assert.equal(await D.Payment.countDocuments({hotel:h._id}),payBefore);
 assert.equal(await D.Reservation.countDocuments({hotel:h._id,reference:bk.data.reference}),0);
 const after=(await req('GET',`/api/demo/${tok}/site`));assert.equal(after.status,200);assert.equal(after.data.hotel.name,'Reset Hotel');
 assert.ok((await req('GET',`/api/admin/demos/${a.demo.id}/activity`)).data.items.some(i=>i.type==='demo_reset'));
 // admin can edit name and notes; the new name appears in the demo and survives a reset
 const e=await req('PATCH',`/api/admin/demos/${a.demo.id}`,{businessName:'Reset Hotel & Spa',adminNotes:'Called on Monday, wants a Growth plan.'});assert.equal(e.status,200);
 assert.equal((await req('GET',`/api/demo/${tok}/site`)).data.hotel.name,'Reset Hotel & Spa');
 await req('POST',`/api/admin/demos/${a.demo.id}/reset`);assert.equal((await req('GET',`/api/demo/${tok}/site`)).data.hotel.name,'Reset Hotel & Spa');
});

test('expiry, extend, disable, enable and delete',async()=>{
 const a=await create({businessName:'Expiry Hotel'}),tok=a.demo.token;
 await D.DemoEnvironment.updateOne({_id:a.demo.id},{expiresAt:new Date(Date.now()-1000)});
 for(const p of [`/api/demo/${tok}/session`,`/api/demo/${tok}/hotel`,`/api/demo/${tok}/site`])assert.equal((await req('GET',p)).status,410,p);
 const bk=await req('POST',`/api/demo/${tok}/site/book`,{});assert.equal(bk.status,410);assert.equal(bk.data.error,'demo_expired');
 // data is not deleted on expiry
 assert.ok(await D.Hotel.exists({_id:(await D.DemoEnvironment.findById(a.demo.id)).hotel}));
 // extend brings it back
 const ex=await req('POST',`/api/admin/demos/${a.demo.id}/extend`,{days:5});assert.equal(ex.status,200);assert.equal(ex.data.demo.status,'active');assert.equal((await req('GET',`/api/demo/${tok}/session`)).status,200);
 // disable blocks access, enable restores it
 const dis=await req('POST',`/api/admin/demos/${a.demo.id}/disable`);assert.equal(dis.data.demo.status,'disabled');
 const blocked=await req('GET',`/api/demo/${tok}/hotel`);assert.equal(blocked.status,403);assert.equal(blocked.data.error,'demo_disabled');
 await req('POST',`/api/admin/demos/${a.demo.id}/enable`);assert.equal((await req('GET',`/api/demo/${tok}/hotel`)).status,200);
 // delete removes the environment and all of its data
 const hotelId=(await D.DemoEnvironment.findById(a.demo.id)).hotel;
 const del=await req('DELETE',`/api/admin/demos/${a.demo.id}`);assert.equal(del.status,200);
 assert.equal(await D.DemoEnvironment.findById(a.demo.id),null);assert.equal(await D.Hotel.findById(hotelId),null);
 assert.equal(await D.Reservation.countDocuments({hotel:hotelId}),0);assert.equal(await D.DemoActivity.countDocuments({demo:a.demo.id}),0);
 assert.equal((await req('GET',`/api/demo/${tok}/session`)).status,404);
});

test('convert to customer creates a real hotel and owner but copies no demo data',async()=>{
 const a=await create({businessName:'Convert Hotel'}),t=await req('POST',`/api/admin/demos/${a.demo.id}/convert`,{ownerName:'Bola Adeyemi',ownerEmail:'Bola@Example.com',phone:'08032223333',address:'12 Allen Avenue, Lagos',plan:'growth'});
 assert.equal(t.status,201,JSON.stringify(t.data));assert.equal(t.data.demo.status,'converted');assert.equal(t.data.customer.planKey,'growth');
 const h=await D.Hotel.findById(t.data.customer.hotelId);assert.ok(h);assert.equal(h.name,'Convert Hotel');assert.notEqual(h.isDemo,true);
 assert.equal(await D.Reservation.countDocuments({hotel:h._id}),0,'no fictional reservations are copied');
 assert.equal(await D.Payment.countDocuments({hotel:h._id}),0);assert.equal(await D.GuestNote.countDocuments({hotel:h._id}),0);
 const u=await D.User.findOne({email:'bola@example.com'});assert.ok(u);assert.equal(u.emailVerified,false);assert.equal(u.memberships[0].role,'owner');
 const sub=await D.Subscription.findOne({hotel:h._id});assert.ok(sub);assert.ok(['trialing','active'].includes(sub.status));
 // the new customer hotel is a normal hotel; the demo stays flagged as a demo (hidden from platform hotel lists that filter isDemo)
 assert.equal(await D.Hotel.countDocuments({isDemo:{$ne:true},name:'Convert Hotel'}),1);assert.equal(await D.Hotel.countDocuments({isDemo:true,name:'Convert Hotel'}),1);
 // a demo cannot be converted twice, and a real account email cannot be reused
 const t2=await req('POST',`/api/admin/demos/${a.demo.id}/convert`,{ownerName:'X Y',ownerEmail:'x@example.com',phone:'08032223333',address:'12 Allen Avenue, Lagos'});
 assert.equal(t2.status,409);
 // the demo remains isolated from the new customer
 const demoHotel=(await D.DemoEnvironment.findById(a.demo.id)).hotel;
 assert.notEqual(String(demoHotel),String(h._id));
});

test('demo hotels never send email or WhatsApp messages',async()=>{
 const a=await create({businessName:'Silent Hotel'}),h=await hotelOf(a);
 assert.equal(await mail.send('guest@example.com','Test','<p>hi</p>',h._id),'skipped');
 assert.equal(await require('../src/notify').whatsapp({hotel:h._id,to:'08031234567',template:'confirm',params:['a']}),'skipped');
 assert.equal(await D.Notification.countDocuments({hotel:h._id,channel:'email'}),0);
});
