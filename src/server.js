require('dotenv').config();const compression=require('compression');
const express=require('express'),mongoose=require('mongoose'),cors=require('cors'),helmet=require('helmet'),cookie=require('cookie-parser'),rate=require('express-rate-limit'),cron=require('node-cron');
const {z}=require('zod'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),crypto=require('crypto');
const D=require('./models'),inv=require('./inventory'),bill=require('./billing'),mail=require('./mail'),hooks=require('./hooks'),extra=require('./extra'),extra2=require('./extra2'),extra3=require('./extra3'),extra4=require('./extra4'),extra5=require('./extra5'),core=require('./core'),demo=require('./demo');
const app=express(),api=express.Router(),wrap=f=>(q,s,n)=>f(q,s,n).catch(n),session=require('./session');
app.set('trust proxy',+process.env.TRUST_PROXY||1);// behind Render/Railway/Vercel: use each visitor's real IP, otherwise every user shares one rate-limit bucket
session.warn();
app.use(helmet());app.use(compression());app.use(require('./cors'));app.use(cookie());
// Webhook needs the raw body for signature verification.
app.post('/api/payments/webhook',express.raw({type:'application/json'}),wrap(async(q,s)=>{
 if(!bill.validSignature(q.body,q.headers['x-paystack-signature']))return s.sendStatus(401);
 const e=JSON.parse(q.body);await extra.webhook(e);s.sendStatus(200)}));
const wa=require('./whatsapp/routes');// one Meta app serves every hotel's number: messages are routed to the right hotel by phone_number_id
app.get('/api/whatsapp/webhook',wa.verify);app.post('/api/whatsapp/webhook',express.raw({type:'application/json',limit:'2mb'}),wa.events);
app.use(express.json({limit:'100kb'}));app.use('/api',(q,s,n)=>q.method==='GET'||q.get('x-requested-with')==='keykonnec'?n():s.status(403).json({error:'Blocked request'}));app.use('/api',(q,s,n)=>{s.set('Cache-Control','private, no-cache');n()});// authenticated and tenant data is never shared-cacheable; public routes opt in below
app.use('/api',rate({windowMs:60000,limit:120}),api);
const seedPlans=require('./plans').seed;
const sign=(res,u)=>res.cookie('t',jwt.sign({id:u.id},process.env.JWT_SECRET,{expiresIn:'7d'}),session.options());
// Auth + tenant: hotel/branch always come from the user's membership, never from the client.
const auth=wrap(async(q,s,n)=>{try{q.user=await D.User.findById(jwt.verify(q.cookies.t,process.env.JWT_SECRET).id)}catch{}
 if(!q.user||q.user.status!=='active')return s.status(401).json({error:'Unauthenticated'});const m=q.user.memberships[0];q.hotelId=m&&m.hotel;q.role=m?m.role:q.user.role;
 if(m){const h=await D.Hotel.findById(m.hotel).select('status').lean();if(!h||h.status!=='active')return s.status(403).json({error:'This hotel account is suspended. Contact keykonnec support.'})}n()});
const need=(...r)=>(q,s,n)=>r.includes(q.role)?n():s.status(403).json({error:'Forbidden'});
const admin=[auth,(q,s,n)=>q.user.role==='admin'?n():s.status(403).json({error:'Forbidden'})];
const audit=(q,action,entity,entityId,detail)=>D.Audit.create({user:q.user.id,hotel:q.hotelId,action,entity,entityId,detail});
const parse=(sch,b)=>sch.parse(b);
// ---- auth
api.post('/auth/register',wrap(async(q,s)=>{const b=parse(z.object({name:z.string().min(2),email:z.string().email(),password:z.string().min(8),hotelName:z.string().min(2),phone:z.string().min(7).max(20),address:z.string().min(5).max(200),plan:z.string().optional()}),q.body);
 if(await D.User.exists({email:b.email}))return s.status(409).json({error:'Email already registered'});
 const slug=b.hotelName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')+'-'+crypto.randomBytes(2).toString('hex');
 const h=await D.Hotel.create({name:b.hotelName,slug,phone:b.phone,address:b.address}),br=await D.Branch.create({hotel:h.id,name:'Main branch'}),now=new Date();
 await extra.initialSub(h.id,b.plan);
 const u=await D.User.create({name:b.name,email:b.email,passwordHash:await bcrypt.hash(b.password,12),role:'owner',emailVerified:false,memberships:[{hotel:h.id,branches:[br.id],role:'owner'}]});
 mail.send(u.email,'Welcome to keykonnec',mail.tpl('Welcome to keykonnec',[`Hi ${b.name.split(' ')[0]}, your hotel ${h.name} is set up. Here is how to start taking bookings:`,['1','Verify your email (we sent a separate message)'],['2','Add your room types, photos and individual rooms'],['3','Add your bank account in Settings so online payments reach you'],['4','Publish your website and share your booking page'],{button:['Open your dashboard',process.env.CLIENT_URL+'/dashboard']},`Your public booking page will be: ${process.env.CLIENT_URL}/h/${slug}`],{badge:['Welcome aboard','green']}),h.id);await extra.sendVerify(u);s.status(201).json({needsVerification:true})}));
api.post('/auth/login',rate({windowMs:9e5,limit:20}),wrap(async(q,s)=>{const u=await D.User.findOne({email:String(q.body.email).toLowerCase()});
 if(!u||!await bcrypt.compare(String(q.body.password),u.passwordHash))return s.status(401).json({error:'Wrong email or password'});if(u.status!=='active')return s.status(403).json({error:'This account is disabled'});if(!u.emailVerified)return s.status(403).json({error:'Please verify your email first. Check your inbox.',needsVerification:true});sign(s,u);s.json({user:{id:u.id,name:u.name,role:u.role}})}));
api.get('/auth/me',auth,(q,s)=>s.json({user:{id:q.user.id,name:q.user.name,role:q.role}}));
api.post('/auth/logout',(q,s)=>s.clearCookie('t',session.clearOptions()).json({ok:true}));
// ---- hotel setup (limits enforced server-side)
// ---- hotel setup, rooms, reservation actions and overview are in core.js (shared with demo environments)
// ---- reservations (dashboard)

// ---- public booking (no account needed)
const pub=wrap(async(q,s,n)=>{const h=await D.Hotel.findOne({slug:q.params.slug,status:'active'});if(!h)return s.sendStatus(404);q.h=h;n()});
api.get('/public/booking/:ref',wrap(async(q,s)=>{const r=await D.Reservation.findOne({reference:q.params.ref,manageToken:String(q.query.token)}).select('-manageToken -hotel');if(!r)return s.sendStatus(404);
 const p=await D.Payment.findOne({reservation:r.id,source:'platform',status:{$in:['pending','flagged','failed']},createdAt:{$gt:new Date(Date.now()-3*864e5)}}).sort({createdAt:-1});if(p){try{await bill.settle(p.reference,await bill.verify(p.reference))}catch{}}// server-side verify on return; also re-checks payments that were flagged or marked failed before the customer finished paying
 {const fr=await D.Reservation.findById(r.id).select('-manageToken');if(['confirmed','checked_in'].includes(fr.status)&&!(fr.assignedRooms||[]).length)await inv.assignRooms(fr);const x=fr.toObject();x.canResume=await require('./bookingService').canResume(fr);{const hd=await D.Hold.findOne({reservation:fr._id,status:'active',expiresAt:{$gt:new Date()}});x.holdExpiresAt=hd&&hd.expiresAt}x.hotel=await D.Hotel.findById(x.hotel).select('slug name phone address policies').lean();
  x.roomType=await D.RoomType.findById(x.roomType).select('name category bedType beds capacity').lean();x.rooms=await D.Room.find({_id:{$in:x.assignedRooms||[]}}).select('number').sort({number:1}).lean();s.json(x)}}));
// ---- platform admin
api.get('/admin/plans',...admin,wrap(async(q,s)=>s.json(await D.Plan.find())));
api.patch('/admin/plans/:id',...admin,wrap(async(q,s)=>s.json(await D.Plan.findByIdAndUpdate(q.params.id,parse(z.object({price:z.number().min(0),commissionRate:z.number().min(0).max(1),rooms:z.number(),branches:z.number(),staff:z.number(),monthlyBookings:z.number(),trialDays:z.number().int().min(0).max(90),features:z.array(z.string())}).partial(),q.body),{new:true}))));
api.get('/admin/commissions',...admin,wrap(async(q,s)=>s.json(await D.Commission.find().sort({createdAt:-1}).limit(100))));
const ctx={api,auth,need,admin,audit,parse,wrap};core.mount(ctx);demo.mount(ctx);extra5.mount(ctx);extra4.mount(ctx);extra3.mount(ctx);extra.mount(ctx);extra2.mount(ctx);wa.mount(ctx);extra.jobs();extra2.jobs();extra3.jobs();wa.jobs();demo.jobs();
app.use((e,q,s,n)=>{if(e.name==='ZodError')return s.status(400).json({error:'Invalid input',details:e.issues});if(e.status&&e.status<500)return s.status(e.status).json({error:e.message});console.error(e);s.status(500).json({error:'Something went wrong'})});
// ---- jobs: expire holds each minute; 
cron.schedule('* * * * *',()=>inv.expireHolds().catch(console.error));require('./domainService').start();// background checks for custom domains that are waiting for DNS, verification or SSL
mongoose.connect(process.env.MONGODB_URI,{maxPoolSize:+process.env.MONGO_POOL_SIZE||20,minPoolSize:2,serverSelectionTimeoutMS:8000,socketTimeoutMS:45000}).then(seedPlans).then(()=>{D.ensureIndexes()}).then(()=>app.listen(process.env.PORT||4000,()=>console.log('API ready')));
module.exports=app;
