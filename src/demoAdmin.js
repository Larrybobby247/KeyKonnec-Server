// Super Admin demo management API: /api/admin/demos (stats, list, detail, edit, extend, disable/enable, reset, delete, convert).
const rate=require("express-rate-limit"),{z}=require("zod"),crypto=require("crypto"),mongoose=require("mongoose"),D=require("./models"),demoData=require("./demoData"),mail=require("./mail");
const OID=x=>new mongoose.Types.ObjectId(String(x)),hex=n=>crypto.randomBytes(n).toString("hex"),add=(d,n)=>new Date(+d+n*864e5);
const fail=(status,message)=>Object.assign(new Error(message),{status});
const sha=x=>crypto.createHash("sha256").update(String(x)).digest("hex");
const esc=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const mgr=()=>demoData;
module.exports=function mountAdmin(ctx,S){
 const {api,admin,wrap,parse}=ctx;
 const {view,statusOf,labelOf,record,restoreSnapshot,purge,createDemo,businessNameSlug}=S;
 const statsFor=async demos=>{
  const ids=demos.map(d=>d._id),hotelIds=demos.map(d=>d.hotel);
  const [visits,bookings,payments]=await Promise.all([
   D.DemoActivity.aggregate([{$match:{demo:{$in:ids},type:{$in:['demo_opened','booking_site_opened']}}},{$group:{_id:'$demo',n:{$sum:1}}}]),
   D.Reservation.aggregate([{$match:{hotel:{$in:hotelIds},channel:{$in:['demo','demo_whatsapp']}}},{$group:{_id:'$hotel',n:{$sum:1}}}]),
   D.Payment.aggregate([{$match:{hotel:{$in:hotelIds},note:'Simulated payment (demo)'}},{$group:{_id:'$hotel',n:{$sum:1}}}])]);
  const m=(a,id)=>(a.find(x=>String(x._id)===String(id))||{}).n||0;
  return d=>({visits:m(visits,d._id),bookings:m(bookings,d.hotel),payments:m(payments,d.hotel)})};
 const load=async id=>{if(!/^[a-f0-9]{24}$/i.test(String(id)))throw fail(404,'Demo not found');const d=await D.DemoEnvironment.findById(id);if(!d)throw fail(404,'Demo not found');return d};
 const adminAudit=(q,action,id,detail)=>D.Audit.create({user:q.user.id,action,entity:'DemoEnvironment',entityId:OID(id),detail});
 // dashboard totals
 api.get('/admin/demos/stats',...admin,wrap(async(q,s)=>{const all=await D.DemoEnvironment.find().select('status convertedCustomerId expiresAt hotel createdAt').lean(),now=new Date();
  const hosts=all.map(d=>d.hotel),visits=await D.DemoActivity.countDocuments({type:{$in:['demo_opened','booking_site_opened']}});
  s.json({total:all.length,active:all.filter(d=>statusOf(d)==='active').length,expired:all.filter(d=>statusOf(d)==='expired').length,disabled:all.filter(d=>d.status==='disabled').length,converted:all.filter(d=>d.convertedCustomerId).length,visits,bookings:await D.Reservation.countDocuments({hotel:{$in:hosts},channel:{$in:['demo','demo_whatsapp']}}),payments:await D.Payment.countDocuments({hotel:{$in:hosts},note:'Simulated payment (demo)'})})}));
 // list: search, status filter, sort, pagination
 api.get('/admin/demos',...admin,wrap(async(q,s)=>{
  const f=q.query.q?{businessName:new RegExp(esc(String(q.query.q).trim()),'i')}:{},p=Math.max(1,+q.query.page||1),lim=Math.min(50,Math.max(5,+q.query.limit||10)),sort=['created','name','visits','bookings','expires'].includes(String(q.query.sort))?String(q.query.sort):'created',dir=q.query.dir==='asc'?1:-1;
  let list=await D.DemoEnvironment.find(f).sort({createdAt:-1}).limit(1000).lean();
  let rows=list.map(d=>({...d,status:statusOf(d)}));
  if(q.query.status)rows=rows.filter(r=>r.status===String(q.query.status));
  const st=await statsFor(rows);rows=rows.map(r=>({...r,...st(r)}));
  rows.sort((a,b)=>sort==='name'?a.businessName.localeCompare(b.businessName)*dir:sort==='visits'?((a.visits-b.visits)||0)*dir:sort==='bookings'?((a.bookings-b.bookings)||0)*dir:sort==='expires'?((new Date(a.expiresAt||0)-new Date(b.expiresAt||0)))*dir:((new Date(a.createdAt)-new Date(b.createdAt)))*dir||0);
  const total=rows.length,items=rows.slice((p-1)*lim,p*lim).map(d=>view(d,{visits:d.visits,bookings:d.bookings,simulatedPayments:d.payments}));
  s.json({items,total,page:p,limit:lim})}));
 // generate: only the name is required
 api.post('/admin/demos',...admin,rate({windowMs:36e5,limit:60}),wrap(async(q,s)=>{
  const b=parse(z.object({businessName:z.string().trim().min(2).max(80),businessType:z.enum(['hotel','shortlet','serviced']).default('hotel'),city:z.string().trim().max(60).optional(),logo:z.string().max(400000).refine(v=>!v||/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/.test(v),'Logo must be a small PNG, JPG or WebP image').optional(),brandColour:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),expiresAt:z.coerce.date().optional(),days:z.number().int().min(1).max(90).optional()}),q.body);
  const exp=b.expiresAt||(b.days?add(new Date(),b.days):undefined);
  const out=await createDemo({...b,expiresAt:exp,createdBy:q.user.id});
  await adminAudit(q,'admin.demo.create',out.demo.id,{businessName:out.demo.businessName});
  s.status(201).json(out)}));
 api.get('/admin/demos/:id',...admin,wrap(async(q,s)=>{const d=await load(q.params.id),st=(await statsFor([d]))(d);
  const [features,activity]=await Promise.all([D.DemoActivity.distinct('type',{demo:d._id}),D.DemoActivity.find({demo:d._id}).sort({at:-1}).limit(60).lean()]);
  s.json({demo:view(d,{visits:st.visits,bookings:st.bookings,simulatedPayments:st.payments}),explored:features.filter(x=>!['receipt_downloaded'].includes(x)).map(t=>({type:t,label:labelOf(t)})),activity:activity.map(a=>({id:a._id,type:a.type,label:labelOf(a.type),meta:a.meta,at:a.at}))})}));
 api.get('/admin/demos/:id/activity',...admin,wrap(async(q,s)=>{const d=await load(q.params.id),p=Math.max(1,+q.query.page||1),lim=30;
  const [items,total]=await Promise.all([D.DemoActivity.find({demo:d._id}).sort({at:-1}).skip((p-1)*lim).limit(lim).lean(),D.DemoActivity.countDocuments({demo:d._id})]);
  s.json({items:items.map(a=>({id:a._id,type:a.type,label:labelOf(a.type),meta:a.meta,at:a.at})),total,page:p})}));
 // edit name, branding, notes
 api.patch('/admin/demos/:id',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);
  const b=parse(z.object({businessName:z.string().trim().min(2).max(80).optional(),businessType:z.enum(['hotel','shortlet','serviced']).optional(),city:z.string().trim().max(60).optional(),adminNotes:z.string().max(5000).optional(),branding:z.object({colour:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),logo:z.string().max(400000).refine(v=>!v||/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/.test(v),'Logo must be a small image').optional()}).optional()}),q.body);
  const h=await D.Hotel.findById(d.hotel);if(!h)throw fail(404,'Demo not found');
  if(b.adminNotes!==undefined)d.adminNotes=b.adminNotes;
  if(b.businessName&&b.businessName!==d.businessName){const old=d.businessName;d.businessName=b.businessName;h.name=b.businessName;
   const w=h.website||{},fix=o=>{if(!o)return o;const x=JSON.parse(JSON.stringify(o));if(x.hero&&x.hero.title===`Welcome to ${old}`)x.hero.title=`Welcome to ${b.businessName}`;if(x.about&&x.about.title===`About ${old}`)x.about.title=`About ${b.businessName}`;if(x.about&&x.about.body)x.about.body=String(x.about.body).replaceAll(old,b.businessName);return x};
   h.website={...w,draft:fix(w.draft),published:fix(w.published)};if(d.snapshot&&d.snapshot.Hotel){d.snapshot.Hotel.name=b.businessName;if(d.snapshot.Hotel.website){const ws=d.snapshot.Hotel.website;ws.draft=fix(ws.draft);ws.published=fix(ws.published)}d.markModified('snapshot')}
  }
  if(b.city!==undefined)d.city=b.city;
  if(b.branding){const br={...d.branding,...b.branding};if(b.branding.logo!==undefined){br.logo=b.branding.logo;h.logo=b.branding.logo;if(d.snapshot&&d.snapshot.Hotel){d.snapshot.Hotel.logo=b.branding.logo;d.markModified('snapshot')}}d.branding=br}
  if(b.businessName)d.branding={...d.branding,initials:mgr().initialsOf(d.businessName)};
  await h.save();await d.save();await adminAudit(q,'admin.demo.edit',d._id,{businessName:d.businessName});s.json({demo:view(d)})}));
 api.post('/admin/demos/:id/extend',...admin,wrap(async(q,s)=>{const d=await load(q.params.id),b=parse(z.object({days:z.number().int().min(1).max(90)}),q.body);
  const base=d.expiresAt&&d.expiresAt>new Date()?d.expiresAt:new Date();d.expiresAt=add(base,b.days);await d.save();await adminAudit(q,'admin.demo.extend',d._id,{days:b.days,expiresAt:d.expiresAt});s.json({demo:view(d)})}));
 api.post('/admin/demos/:id/disable',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);d.status='disabled';d.disabledAt=new Date();await d.save();await adminAudit(q,'admin.demo.disable',d._id);s.json({demo:view(d)})}));
 api.post('/admin/demos/:id/enable',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);d.status='active';d.disabledAt=undefined;await d.save();await adminAudit(q,'admin.demo.enable',d._id);s.json({demo:view(d)})}));
 api.post('/admin/demos/:id/reset',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);await restoreSnapshot(d);await record(d,'demo_reset');await adminAudit(q,'admin.demo.reset',d._id);
  const fresh=await D.DemoEnvironment.findById(d._id);s.json({demo:view(fresh)})}));
 api.delete('/admin/demos/:id',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);await purge(d);await D.Audit.create({user:q.user.id,action:'admin.demo.delete',entity:'DemoEnvironment',entityId:d._id,detail:{businessName:d.businessName}});s.json({ok:true})}));
 // convert: opens the normal customer onboarding (new hotel + owner + plan). Fictional demo data is never copied.
 api.post('/admin/demos/:id/convert',...admin,wrap(async(q,s)=>{const d=await load(q.params.id);if(d.convertedCustomerId)throw fail(409,'This demo has already been converted to a customer.');
  const b=parse(z.object({ownerName:z.string().trim().min(2).max(80),ownerEmail:z.string().email(),phone:z.string().trim().min(7).max(20),address:z.string().trim().min(5).max(200),plan:z.string().min(2).max(30).optional()}),q.body);
  const email=b.ownerEmail.toLowerCase();if(await D.User.exists({email}))throw fail(409,'That email already has a KeyKonnec account. Use another email.');
  const planKey=b.plan||'starter',pl=await D.Plan.findOne({key:planKey,active:true});if(!pl)throw fail(400,'Choose a valid plan.');
  let h,u;
  try{
   const base=businessNameSlug(d.businessName),slug=base+'-'+hex(2);
   h=await D.Hotel.create({name:d.businessName,slug,phone:b.phone,address:b.address,logo:(d.branding&&d.branding.logo)||'',status:'active'});
   const br=await D.Branch.create({hotel:h._id,name:'Main branch'});
   const extra=require('./extra');await extra.initialSub(h._id,planKey);
   u=await D.User.create({name:b.ownerName,email,passwordHash:await require('bcryptjs').hash(crypto.randomBytes(24).toString('hex'),12),role:'owner',emailVerified:false,memberships:[{hotel:h._id,branches:[br._id],role:'owner'}]});
   const t=hex(24);u.resetHash=sha(t);u.resetExp=new Date(Date.now()+7*864e5);await u.save();
   const html=mail.tpl('Welcome to keykonnec',[`Hi ${b.ownerName.split(' ')[0]},`,`Your hotel ${d.businessName} is ready to be set up on keykonnec. Set your password to open your dashboard and finish your onboarding.`,{button:['Set my password',`${process.env.CLIENT_URL}/reset?token=${t}`]},['Plan chosen',pl.name],{note:'This link works for 7 days. A demo was prepared for you; no demo bookings, guests or payments were copied into your account.'}],{badge:['Welcome aboard','green']});
   mail.send(u.email,'Welcome to keykonnec — set your password',html,h._id).catch(()=>{});
   d.convertedCustomerId=h._id;await d.save();
   await adminAudit(q,'admin.demo.convert',d._id,{hotelId:h._id,plan:planKey});
   s.status(201).json({demo:view(d),customer:{hotelId:String(h._id),hotelName:h.name,ownerEmail:email,plan:pl.name,planKey:planKey,status:await (async()=>{const sub=await D.Subscription.findOne({hotel:h._id}).lean();return sub&&sub.status==='trialing'?'trialing':sub&&sub.pendingPlan?'pending_payment':'free'})()}})
  }catch(e){if(u)await D.User.deleteOne({_id:u._id}).catch(()=>{});if(h){await D.Subscription.deleteMany({hotel:h._id}).catch(()=>{});await D.Branch.deleteMany({hotel:h._id}).catch(()=>{});await D.Hotel.deleteOne({_id:h._id}).catch(()=>{})}throw e}}));
};
