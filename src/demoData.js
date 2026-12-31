// Seeded sample data for demo environments. Every demo gets its own seed, so two demos never show the same rooms,
// guests, reservations or revenue. All names, emails and phone numbers are fictional. Nothing here touches real data.
const crypto=require('crypto'),bcrypt=require('bcryptjs'),D=require('./models'),inv=require('./inventory');
const r2=n=>Math.round(n*100)/100,hex=n=>crypto.randomBytes(n).toString('hex');
const rng=seed=>{let a=parseInt(crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0,8),16)>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}};
exports.rng=rng;
const int=(R,a,b)=>a+Math.floor(R()*(b-a+1)),pick=(R,a)=>a[Math.floor(R()*a.length)],chance=(R,p)=>R()<p;
const shuffle=(R,a)=>{const x=[...a];for(let i=x.length-1;i>0;i--){const j=Math.floor(R()*(i+1));[x[i],x[j]]=[x[j],x[i]]}return x};
const DAY=864e5,utc=d=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())),add=(d,n)=>new Date(+d+n*DAY);
const initialsOf=name=>String(name||'Demo').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('')||'D';
exports.initialsOf=initialsOf;
const PALETTE=[['#0D2B2A','#1C5D57'],['#1C5D57','#2E7D74'],['#5B3A1A','#D9A441'],['#243B53','#486581'],['#3B2F5C','#6B5B95'],['#0F3D3E','#7A9E7E'],['#4A2C2A','#B5654F']];
// A reusable, generated illustration for a room or apartment type (no external photos are used or scraped).
const svgImage=(label,c1,c2,apt)=>{const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const art=apt
  ?`<rect x="330" y="420" width="540" height="150" rx="28" fill="#ffffff" opacity=".16"/><rect x="290" y="360" width="120" height="200" rx="26" fill="#ffffff" opacity=".22"/><rect x="790" y="360" width="120" height="200" rx="26" fill="#ffffff" opacity=".22"/><rect x="410" y="300" width="380" height="140" rx="24" fill="#ffffff" opacity=".14"/>`
  :`<rect x="330" y="450" width="540" height="110" rx="18" fill="#ffffff" opacity=".18"/><rect x="330" y="350" width="30" height="230" rx="10" fill="#ffffff" opacity=".3"/><rect x="840" y="350" width="30" height="230" rx="10" fill="#ffffff" opacity=".3"/><rect x="360" y="400" width="510" height="90" rx="16" fill="#ffffff" opacity=".26"/><rect x="390" y="360" width="170" height="70" rx="16" fill="#ffffff" opacity=".34"/><rect x="580" y="360" width="170" height="70" rx="16" fill="#ffffff" opacity=".34"/><circle cx="930" cy="250" r="56" fill="#D9A441" opacity=".55"/>`;
 const s=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="1200" height="800" fill="url(#g)"/>${art}<text x="600" y="680" text-anchor="middle" font-family="Georgia,serif" font-size="46" fill="#ffffff" opacity=".92">${esc(label)}</text><text x="600" y="726" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-size="22" letter-spacing="4" fill="#ffffff" opacity=".6">SAMPLE ROOM IMAGE</text></svg>`;
 return 'data:image/svg+xml;base64,'+Buffer.from(s).toString('base64')};

const FIRST=['Adaeze','Chinedu','Aisha','Tunde','Ngozi','Emeka','Fatima','Bola','Ifeanyi','Kemi','Yusuf','Amaka','Segun','Zainab','Obinna','Funke','Musa','Chioma','Damilare','Halima','Uche','Blessing','Ibrahim','Temitope','Nneka','Sadiq','Adebayo','Grace','Kelechi','Rukayat','Oluwaseun','Chiamaka','Bashir','Yetunde','Kingsley','Amina'];
const LAST=['Okafor','Adeyemi','Bello','Nwosu','Eze','Mohammed','Balogun','Obi','Abubakar','Ogunleye','Chukwu','Lawal','Adebisi','Umeh','Sani','Ojo','Ibeh','Danjuma','Oladipo','Onuoha','Yakubu','Afolabi','Nnamdi','Usman','Ajayi','Okeke','Garba','Oyelaran','Chidozie','Ilori','Adeleke','Nwachukwu','Bamidele','Salami','Ojo-Lanre'];
const STREETS=['Ademola Adetokunbo Crescent','Allen Avenue','Aminu Kano Crescent','Bourdillon Road','Ring Road','Awolowo Way','Independence Layout','Gwarinpa Avenue','Maryland Crescent','Opebi Road','Sani Abacha Way','Airport Road'];
const CITIES=['Lagos','Abuja','Port Harcourt','Ibadan','Enugu','Benin City','Kano','Abeokuta','Jos','Uyo'];
const AMEN=['Air conditioning','Smart television','Wi-Fi','Private bathroom','Breakfast','Refrigerator','Balcony','Room service','Kitchenette','Swimming pool access','Work desk','Safe'];
const CATS={
 hotel:[
  ['Standard Room','standard',22000,34000,2,'Queen bed',1,'Cozy room with all the essentials for a comfortable night.'],
  ['Deluxe Room','deluxe',36000,48000,2,'King bed',1,'A brighter, larger room with premium bedding and a seating corner.'],
  ['Executive Room','executive',50000,68000,2,'King bed',1,'Extra space and a work desk for business or a longer stay.'],
  ['Premium Room','premium',65000,85000,3,'King bed',1,'Our most requested room, with upgraded amenities and a view.'],
  ['Junior Suite','junior-suite',72000,96000,3,'King bed',2,'A separate sitting area and a king bed for a restful stay.'],
  ['Luxury Suite','luxury-suite',90000,128000,4,'King bed',2,'A spacious suite with a lounge area and premium finishes.'],
  ['Presidential Suite','presidential-suite',150000,240000,4,'King bed',2,'The finest suite in the house, with a private lounge and dining space.'],
  ['Family Suite','family-suite',85000,120000,5,'King bed + 2 singles',2,'Room for the whole family, with a separate sleeping area for the children.']],
 shortlet:[
  ['Studio Apartment','studio',30000,45000,2,'Double bed',1,'A neat open-plan studio with a kitchenette and a comfortable sleeping area.'],
  ['One-Bedroom Apartment','one-bedroom',45000,65000,2,'Queen bed',1,'A private bedroom, a living room and a full kitchen for a short stay.'],
  ['Two-Bedroom Apartment','two-bedroom',68000,95000,4,'2 queen beds',2,'Two bedrooms, a shared lounge and a dining area. Ideal for families.'],
  ['Three-Bedroom Apartment','three-bedroom',98000,145000,6,'2 queen beds + 1 double',3,'A large apartment with three bedrooms, a lounge and a fully fitted kitchen.'],
  ['Luxury Penthouse','penthouse',165000,280000,6,'2 king beds + 2 singles',3,'Top-floor penthouse with a wide lounge, dining area and city views.']],
 serviced:[
  ['Studio Apartment','studio',34000,50000,2,'Double bed',1,'A serviced studio with housekeeping, kitchenette and fast Wi-Fi.'],
  ['One-Bedroom Apartment','one-bedroom',52000,72000,2,'Queen bed',1,'A serviced one-bedroom apartment with housekeeping and a full kitchen.'],
  ['Two-Bedroom Apartment','two-bedroom',76000,105000,4,'2 queen beds',2,'A serviced two-bedroom apartment with a lounge, dining area and housekeeping.'],
  ['Three-Bedroom Apartment','three-bedroom',110000,160000,6,'2 queen beds + 1 double',3,'A serviced three-bedroom apartment for families and small teams.'],
  ['Luxury Penthouse','penthouse',180000,300000,6,'2 king beds + 2 singles',3,'A serviced penthouse with a private lounge, dining space and skyline views.']]};
const TYPE_LABEL={hotel:'Hotel',shortlet:'Shortlet',serviced:'Serviced Apartment'};
const SOURCE_TXT={online:'Website',phone:'Phone',walk_in:'Walk-in',whatsapp:'WhatsApp'};

// Creates all demo records for a hotel. Returns a short summary for the admin success screen.
exports.generate=async({hotel,branch,demoId,name,type='hotel',city='Lagos',seed,ownerUser})=>{
 const R=rng(seed),today=utc(new Date()),now=new Date(),apt=type!=='hotel',pal=pick(R,PALETTE);
 city=city||pick(R,CITIES);
 const phone=()=>'+234'+pick(R,['803','805','807','810','813','816','703','706','809','902','906'])+String(int(R,1000000,9999999));
 const hPhone=phone(),hEmail='hello@'+String(hotel.slug||'demo').replace(/[^a-z0-9-]/g,'')+'.example.com';
 // ---------- staff (fictional profiles, no login: status disabled) ----------
 const staffRoles=[['Hotel Manager','manager'],['Receptionist','receptionist'],['Accountant','accountant'],['Front Desk Supervisor','manager']];
 const staff=[];
 for(const [roleName,mRole] of staffRoles){const fn=pick(R,FIRST),ln=pick(R,LAST);const u=await D.User.create({name:fn+' '+ln,email:`${fn}.${ln}.${hex(2)}@staff.demo.keykonnec.test`.toLowerCase(),passwordHash:bcrypt.hashSync(hex(16),10),role:'staff',status:'disabled',emailVerified:false,memberships:[{hotel:hotel._id,branches:[branch._id],role:mRole}]});staff.push({u,roleName})}
 const anyStaff=()=>pick(R,staff).u._id;
 // ---------- room types ----------
 const cats=CATS[type]||CATS.hotel,nTypes=Math.min(cats.length,apt?int(R,2,3):int(R,3,5));
 const chosen=[cats[0],...shuffle(R,cats.slice(1)).slice(0,nTypes-1)].sort((a,b)=>a[2]-b[2]);
 const types=[];
 for(const [tname,tcat,lo,hi,cap,bed,beds,desc] of chosen){
  const price=Math.round(int(R,lo,hi)/500)*500,amen=shuffle(R,AMEN).slice(0,apt?int(R,7,9):int(R,5,8));
  if(!amen.includes('Wi-Fi'))amen.unshift('Wi-Fi');if(!amen.includes('Air conditioning'))amen.push('Air conditioning');
  const img=svgImage(tname,pal[0],pal[1],apt);
  const t=await D.RoomType.create({hotel:hotel._id,branch:branch._id,name:tname,category:tcat,description:`${desc} ${tname} at ${name}, ${city}.`,price,capacity:cap,bedType:bed,beds,size:apt?int(R,35,140):int(R,22,60),amenities:amen,images:[{url:img,publicId:'demo-'+tcat,format:'png',caption:tname+' at '+name}],featured:types.length<2,active:true,minStay:0,maxStay:0});
  types.push(t)}
 // ---------- rooms ----------
 const totalRooms=apt?int(R,6,12):int(R,10,25),counts=types.map(()=>1);let left=totalRooms-types.length;
 const weights=types.map((_,i)=>Math.max(1,types.length-i+1));while(left-->0){const tot=weights.reduce((a,b)=>a+b,0);let r=R()*tot;let i=0;while(i<weights.length-1&&r>=weights[i]){r-=weights[i];i++}counts[i]++}
 const rooms=[];
 for(let i=0;i<types.length;i++)for(let j=0;j<counts[i];j++)rooms.push(await D.Room.create({hotel:hotel._id,branch:branch._id,roomType:types[i]._id,number:String((i+1)*100+j+1),status:'vacant',housekeeping:'clean',active:true}));
 // one room out of service for maintenance and one being cleaned, so status filters have something to show
 let maintRoom=null,cleanRoom=null;
 if(rooms.length>=10&&types.length){maintRoom=rooms[rooms.length-1];await D.Room.updateOne({_id:maintRoom._id},{status:'maintenance',maintenanceNote:'Air conditioner servicing'});maintRoom.status='maintenance'}
 if(rooms.length>=8){cleanRoom=[...rooms].reverse().find(r=>!maintRoom||String(r._id)!==String(maintRoom._id));if(cleanRoom){await D.Room.updateOne({_id:cleanRoom._id},{status:'cleaning',housekeeping:'dirty'});cleanRoom.status='cleaning'}}
 // ---------- guests ----------
 const guests=[],nGuests=int(R,14,24),usedEm=new Set();
 for(let i=0;i<nGuests;i++){const fn=pick(R,FIRST),ln=pick(R,LAST);let em=`${fn}.${ln}@example.com`.toLowerCase();while(usedEm.has(em))em=`${fn}.${ln}${i}@example.com`.toLowerCase();usedEm.add(em);guests.push({name:fn+' '+ln,email:em,phone:phone(),visits:0,spent:0,last:null})}
 const guestFor=()=>{const g=pick(R,guests);if(chance(R,.75)&&g.visits>0)return g;const fresh=guests.find(x=>x.visits===0);return fresh&&chance(R,.6)?fresh:g};
 // ---------- reservations + payments ----------
 const busy=new Map(),usedRef=new Set(),reservations=[],payments=[];
 const newRef=()=>{let r;do{r='KK-'+hex(4).toUpperCase()}while(usedRef.has(r));usedRef.add(r);return r};
 const roomFree=(room,ci,co)=>{const b=busy.get(String(room._id));if(b&&b.some(([a,e])=>a<co&&e>ci))return false;return true};
 const METHOD={online:()=>chance(R,.55)?'card':'online',whatsapp:()=>chance(R,.6)?'bank_transfer':'card',phone:()=>chance(R,.6)?'bank_transfer':'cash',walk_in:()=>chance(R,.8)?'cash':'card'};
 const mkPayments=(r,paid,mode,source)=>{if(paid<=0)return[];const m=METHOD[source]();const base=new Date(+r.createdAt+int(R,1,6)*36e5);
  const arr=[];if(mode==='full'&&paid>25000&&chance(R,.3)){const a=Math.round(paid*int(R,45,60)/100/100)*100||Math.round(paid/2);const b=r2(paid-a);arr.push([a,base],[b,new Date(Math.max(+base+36e5,+r.checkIn-int(R,0,2)*DAY))])}else arr.push([paid,base]);
  return arr.map(([amount,at])=>({hotel:r.hotel,branch:r.branch,reservation:r._id,amount:r2(amount),currency:'NGN',source:'manual_external',method:m,kind:'booking',reference:'DEMO-PAY-'+hex(6).toUpperCase(),status:'success',verified:true,note:'Sample payment (generated)',createdAt:at,updatedAt:at}))};
 const addReservation=async(o)=>{const {status,checkIn,checkOut,source,paidMode='full',qty=1,staffUser}=o;const nights=Math.round((checkOut-checkIn)/DAY);if(nights<1)return false;
  for(const ci of shuffle(R,types.map((_,i)=>i))){const t=types[ci],tRooms=rooms.filter(x=>String(x.roomType)===String(t._id)&&!['maintenance','cleaning','out_of_service'].includes(x.status));
   const hold=['confirmed','checked_in','pending','requested'].includes(status);
   if(hold){try{await inv.reserve(t._id,checkIn,checkOut,qty)}catch(e){if(e.message==='SOLD_OUT')continue;throw e}}
   let assigned=[];
   if(['confirmed','checked_in'].includes(status)){const free=tRooms.filter(x=>roomFree(x,checkIn,checkOut)).slice(0,Math.max(0,qty));if(free.length<qty){if(hold)await inv.release(t._id,inv.nightsOf(checkIn,checkOut),qty);continue}assigned=free.map(x=>x._id);
    for(const rm of free){const b=busy.get(String(rm._id))||[];b.push([checkIn,checkOut]);busy.set(String(rm._id),b);if(status==='checked_in'&&checkIn<=today&&checkOut>today){rm.status='occupied';await D.Room.updateOne({_id:rm._id},{status:'occupied'})}}}
   const total=r2(t.price*nights*qty),g=guestFor();
   const paid=paidMode==='full'?total:paidMode==='partial'?Math.round(total*int(R,30,60)/100/100)*100:0;
   const createdAt=o.createdAt||new Date(Math.max(+checkIn-int(R,2,18)*DAY,+now-int(R,0,20)*DAY));
   const r=await D.Reservation.create({hotel:hotel._id,branch:branch._id,roomType:t._id,guest:{name:g.name,email:g.email,phone:g.phone},checkIn,checkOut,adults:Math.min(t.capacity*qty,int(R,1,t.capacity*qty)),qty,accommodation:total,tax:0,discount:0,total,paid,currency:'NGN',source,status,paymentStatus:paid>=total&&total>0?'paid':paid>0?'partial':'unpaid',reference:newRef(),manageToken:hex(24),commissionRate:0,assignedRooms:assigned,notes:o.notes,createdAt,updatedAt:createdAt});
   if(hold)await D.Hold.create({hotel:hotel._id,branch:branch._id,roomType:t._id,checkIn,checkOut,qty,expiresAt:new Date('2999-01-01'),status:'converted',reservation:r._id});
   for(const p of mkPayments(r,paid,paidMode,source))payments.push(await D.Payment.create(p));
   g.visits++;g.spent+=paid;if(!g.last||r.checkIn>g.last)g.last=r.checkIn;reservations.push(r);return true}
  return false};
 const sources=['online','online','online','whatsapp','whatsapp','phone','walk_in'];
 // past 90 days: checked out, cancelled, no-show
 for(let i=0,n=int(R,26,44);i<n;i++){const nights=int(R,1,5),ci=add(today,-int(R,nights+1,90)),co=add(ci,nights);const roll=R();
  if(roll<.84)await addReservation({status:'checked_out',checkIn:ci,checkOut:co,nights,source:pick(R,sources),paidMode:'full',staffUser:anyStaff()});
  else if(roll<.95)await addReservation({status:'cancelled',checkIn:ci,checkOut:co,source:pick(R,sources),paidMode:'none',staffUser:anyStaff()});
  else await addReservation({status:'no_show',checkIn:ci,checkOut:co,source:pick(R,sources),paidMode:'none',staffUser:anyStaff()})}
 // in-house guests and departures today
 for(let i=0,n=int(R,2,5);i<n;i++)await addReservation({status:'checked_in',checkIn:add(today,-int(R,1,4)),checkOut:add(today,int(R,1,4)),source:pick(R,sources),paidMode:chance(R,.7)?'full':'partial',staffUser:anyStaff()});
 for(let i=0,n=int(R,1,2);i<n;i++)await addReservation({status:'checked_in',checkIn:add(today,-int(R,2,5)),checkOut:today,source:pick(R,sources),paidMode:'full',staffUser:anyStaff()});
 // arrivals today
 for(let i=0,n=int(R,2,4);i<n;i++)await addReservation({status:'confirmed',checkIn:today,checkOut:add(today,int(R,1,4)),source:pick(R,sources),paidMode:chance(R,.65)?'full':'partial',staffUser:anyStaff()});
 // future confirmed, pending and requested
 for(let i=0,n=int(R,10,18);i<n;i++){const ci=add(today,int(R,1,30)),co=add(ci,int(R,1,6));await addReservation({status:'confirmed',checkIn:ci,checkOut:co,source:pick(R,sources),paidMode:chance(R,.5)?'full':chance(R,.6)?'partial':'none',staffUser:anyStaff()}).then(ok=>{if(!ok)return});}
 for(let i=0,n=int(R,2,4);i<n;i++){const ci=add(today,int(R,1,25)),co=add(ci,int(R,1,4));await addReservation({status:'pending',checkIn:ci,checkOut:co,source:'online',paidMode:'none'})}
 for(let i=0,n=int(R,1,2);i<n;i++){const ci=add(today,int(R,1,20)),co=add(ci,int(R,1,4));await addReservation({status:'requested',checkIn:ci,checkOut:co,source:pick(R,['whatsapp','phone']),paidMode:'none'})}
 for(let i=0,n=int(R,1,3);i<n;i++){const ci=add(today,int(R,1,25)),co=add(ci,int(R,1,4));await addReservation({status:'cancelled',checkIn:ci,checkOut:co,source:pick(R,sources),paidMode:'none',staffUser:anyStaff()})}
 // ---------- guest notes ----------
 for(const g of shuffle(R,guests).slice(0,Math.min(6,Math.max(3,Math.floor(guests.length/3)))))if(g.visits>0)await D.GuestNote.create({hotel:hotel._id,email:g.email,notes:pick(R,['Prefers a quiet room on a high floor.','Usually arrives late in the evening.','Likes a room with a balcony.','Books for business trips.','Travels with family.']),preferences:pick(R,['High floor','Extra pillows','Late check-out','Airport pickup']),tags:shuffle(R,['VIP','Returning guest','Corporate','Family','Weekend']).slice(0,2)});
 // ---------- activity log (references real generated records) ----------
 const logs=[];
 const staffName=id=>{const s=staff.find(x=>String(x.u._id)===String(id));return s?s.roleName:'Staff'};
 const log=(action,entity,entityId,detail,at,user)=>{logs.push({user:user||anyStaff(),hotel:hotel._id,action,entity,entityId,detail,createdAt:at,updatedAt:at})};
 for(const t of types)log('roomtype.create','RoomType',t._id,{name:t.name,price:t.price},new Date(+now-int(R,60,88)*DAY));
 for(const rm of rooms.slice(0,4))log('room.create','Room',rm._id,{number:rm.number},new Date(+now-int(R,55,80)*DAY));
 if(types[0])log('roomtype.update','RoomType',types[0]._id,{price:types[0].price},new Date(+now-int(R,20,40)*DAY));
 const recent=[...reservations].sort((a,b)=>b.createdAt-a.createdAt).slice(0,12);
 for(const r of recent){if(!r.createdAt||r.createdAt>now)continue;log('reservation.'+(r.status==='checked_out'?'checked_out':r.status==='checked_in'?'checked_in':r.status==='cancelled'?'cancelled':r.status==='confirmed'?'confirmed':'created'),'Reservation',r._id,{reference:r.reference,guest:r.guest.name},r.createdAt);
  if(r.status==='checked_out')log('reservation.checked_in','Reservation',r._id,{reference:r.reference},new Date(Math.min(+now-36e5,+r.checkIn+14*36e5)));
  if(r.status==='checked_in')log('reservation.checked_in','Reservation',r._id,{reference:r.reference},new Date(Math.min(+now-36e5,+r.checkIn+14*36e5)))}
 for(const p of shuffle(R,payments).slice(0,Math.min(10,payments.length)))log('payment.manual','Payment',p._id,{amount:p.amount},p.createdAt);
 for(const p of payments.slice(0,4))log('receipt.generated','Payment',p._id,{reference:p.reference},new Date(Math.min(+now-6e5,+p.createdAt+12e5)));
 if(types[1])log('roomtype.update','RoomType',types[1]._id,{fields:['amenities']},new Date(+now-int(R,3,10)*DAY));
 const validLogs=logs.filter(l=>l.createdAt<=now);await D.Audit.insertMany(validLogs);
 // ---------- in-app notifications ----------
 const bell=recent.slice(0,4);
 for(const r of bell)await D.Notification.create({hotel:hotel._id,reservation:r._id,channel:'inapp',kind:r.paid>0?'booking':'booking',title:r.paid>0?`New paid booking from ${r.guest.name}`:`New booking request from ${r.guest.name}`,subject:'New booking',body:`${(types.find(t=>String(t._id)===String(r.roomType))||{}).name||'Room'} · ₦${Number(r.total).toLocaleString('en-NG')}${r.paid>0?' paid':' · awaiting your response'}`,link:'/dashboard/reservations',status:'delivered',read:chance(R,.5),createdAt:r.createdAt>now?now:r.createdAt});
 // ---------- website content (published) ----------
 const revNames=shuffle(R,guests).slice(0,3),reviews=revNames.map(g=>({name:g.name,rating:pick(R,[5,5,5,4]),text:pick(R,[`Lovely stay at ${name}. The room was spotless and the team was very welcoming.`,`Great location in ${city} and check-in was quick. I will stay again.`,`Comfortable bed, fast Wi-Fi and an excellent breakfast. Good value for money.`,`The staff went out of their way to help us. Our family really enjoyed it.`])}));
 const site={hero:{title:`Welcome to ${name}`,subtitle:`${TYPE_LABEL[type]||'Hotel'} in ${city}. Comfortable ${apt?'apartments':'rooms'}, warm service and easy online booking.`,image:''},
  about:{title:`About ${name}`,body:`${name} is a ${(TYPE_LABEL[type]||'Hotel').toLowerCase()} in ${city}, built for guests who value comfort and simplicity. ${apt?'Each apartment is furnished for everyday living, with a kitchenette or full kitchen and housekeeping on request.':'Each room is designed for a restful night, with air conditioning, fast Wi-Fi and a private bathroom.'} Our team is on hand from check-in to check-out.`,image:''},
  amenities:shuffle(R,['Free Wi-Fi','Air conditioning','24-hour reception','Power backup','Parking','Breakfast','Airport pickup','Laundry','Security','Room service']).slice(0,8),
  reviews,contact:{phone:hPhone,email:hEmail,address:`${int(R,1,90)} ${pick(R,STREETS)}, ${city}`,whatsapp:hPhone,hours:'Open 24 hours'},social:{},
  policies:{cancellation:'Free cancellation up to 24 hours before check-in. Later cancellations attract a one-night charge.',privacy:`${name} respects your privacy. Your details are used only to manage your booking.`,terms:`Rates are per ${apt?'apartment':'room'}, per night. Valid ID is required at check-in.`},gallery:[]};
 await D.Hotel.updateOne({_id:hotel._id},{$set:{website:{status:'published',publishedAt:now,draft:site,published:site}}});
 return {rooms:rooms.length,roomTypes:types.length,reservations:reservations.length,payments:payments.length,guests:guests.length,staff:staff.length,logs:validLogs.length,hero:site.hero.title,phone:hPhone,address:site.contact.address,city,reservationsCount:reservations.length};
};
exports.SOURCE_TXT=SOURCE_TXT;
