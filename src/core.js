// Core hotel dashboard routes (hotel setup, rooms, reservation actions, manual payments, overview).
// Mounted once for real customers in server.js and once for each demo environment in demo.js, so both share the same logic.
const D=require('./models'),inv=require('./inventory'),bill=require('./billing'),hooks=require('./hooks'),mail=require('./mail'),svc=require('./bookingService');
const {z}=require('zod'),crypto=require('crypto'),mongoose=require('mongoose');
exports.mount=({api,auth,need,audit,parse,wrap})=>{
// ---- hotel setup (limits enforced server-side)
api.get('/hotel',auth,wrap(async(q,s)=>{const [h,e,b]=await Promise.all([D.Hotel.findById(q.hotelId).select('-payout.subaccountCode -icalToken -website.draft -website.published'),bill.entitlements(q.hotelId),D.Branch.find({hotel:q.hotelId,_id:{$in:q.user.memberships[0].branches}})]);// a user only ever sees the branches they were added to
s.json({hotel:h,subscription:e.sub,plan:e.plan,branches:b})}));

api.post('/rooms',auth,need('owner','manager'),wrap(async(q,s)=>{const b=parse(z.object({roomType:z.string(),number:z.string()}),q.body);
 const rt=await D.RoomType.findOne({_id:b.roomType,hotel:q.hotelId});if(!rt)return s.status(404).json({error:'Room type not found'});
 const {plan}=await bill.entitlements(q.hotelId);if(plan.rooms&&await D.Room.countDocuments({hotel:q.hotelId,active:true})>=plan.rooms)return s.status(402).json({error:`Your ${plan.name} plan allows ${plan.rooms} rooms. Upgrade to add more.`});
 try{s.status(201).json(await D.Room.create({hotel:q.hotelId,branch:rt.branch,roomType:rt.id,number:b.number.trim()}))}catch(e){if(e.code===11000)return s.status(409).json({error:`Room number ${b.number.trim()} already exists. Use a different number.`});throw e}}));
api.patch('/rooms/:id/status',auth,need('owner','manager','receptionist'),wrap(async(q,s)=>{const r=await D.Room.findOneAndUpdate({_id:q.params.id,hotel:q.hotelId},{status:z.enum(['vacant','occupied','cleaning','maintenance','out_of_service']).parse(q.body.status)},{new:true});
 if(!r)return s.sendStatus(404);await audit(q,'room.status','Room',r.id,{status:r.status});s.json(r)}));
// ---- reservations (dashboard)
const move=(to,from)=>[auth,wrap(async(q,s)=>{const r=await D.Reservation.findOne({_id:q.params.id,hotel:q.hotelId,branch:{$in:q.user.memberships[0].branches}});if(!r)return s.sendStatus(404);
 if(!from.includes(r.status))return s.status(409).json({error:`Cannot do this while ${r.status}`});if(to==='checked_in'&&r.checkIn>new Date(Date.now()+36e5))return s.status(409).json({error:`Check-in opens on the arrival date (${r.checkIn.toISOString().slice(0,10)}). Change the dates with Modify if the guest is arriving early.`});if(to==='no_show'&&r.checkIn>new Date())return s.status(409).json({error:'A no-show can be recorded once the arrival date has started'});if(to==='cancelled'&&r.paid>0&&q.role!=='owner'&&(await bill.entitlements(q.hotelId)).plan.features.includes('approvals')){await require('./extra3').requestApproval(q,'cancel',{reservation:r.id});return s.status(202).json({pending:true,message:'Sent to the owner for approval'})}
 if(['cancelled','no_show'].includes(to))await svc.releaseHold(r);
 if(to==='checked_in')r.assignedRooms=await inv.assignRooms({...r.toObject(),status:'confirmed'});if(['cancelled','no_show'].includes(to))r.assignedRooms=[];
 r.status=to;await r.save();if(to==='checked_in')await D.Room.updateMany({_id:{$in:r.assignedRooms}},{status:'occupied'});if(to==='checked_out')await D.Room.updateMany({_id:{$in:r.assignedRooms}},{status:'vacant',housekeeping:'dirty'});if(to==='checked_out')await bill.commissionFor(r);if(to==='cancelled'&&r.guest.email){const [hh,tt]=await Promise.all([D.Hotel.findById(r.hotel).lean(),D.RoomType.findById(r.roomType).lean()]),m=require('./emails').guestCancelled({hotel:hh,r,type:tt});mail.send(r.guest.email,m.subject,m.html,r.hotel)}await audit(q,'reservation.'+to,'Reservation',r.id);hooks.emit(q.hotelId,'reservation.'+to,{reference:r.reference});s.json(r)})];
api.post('/reservations/:id/cancel',...move('cancelled',['pending','confirmed']));
api.post('/reservations/:id/check-in',...move('checked_in',['confirmed']));
api.post('/reservations/:id/check-out',...move('checked_out',['checked_in']));
api.post('/reservations/:id/no-show',...move('no_show',['confirmed']));
api.post('/reservations/:id/manual-payments',auth,need('owner','manager'),wrap(async(q,s)=>{const b=parse(z.object({amount:z.number().positive(),method:z.enum(['cash','bank_transfer','other']),note:z.string().optional()}),q.body);
 const r=await D.Reservation.findOne({_id:q.params.id,hotel:q.hotelId,branch:{$in:q.user.memberships[0].branches}});if(!r)return s.sendStatus(404);
 if(['cancelled','expired','no_show'].includes(r.status))return s.status(409).json({error:`Payments cannot be recorded on a ${r.status.replace('_',' ')} reservation`});
 const owing=Math.max(0,r.total-r.paid);if(owing<=0)return s.status(409).json({error:'This reservation is already paid in full.'});
 if(b.amount>owing)return s.status(409).json({error:`The balance is only ₦${owing.toLocaleString('en-NG')}. Enter that amount or less.`,owing});
 // The hotel recording the payment is the confirmation: it counts straight away, so no separate verify step is needed.
 const p=await D.Payment.create({hotel:r.hotel,branch:r.branch,reservation:r.id,amount:b.amount,currency:r.currency,source:'manual_external',method:b.method,note:b.note,reference:'MAN-'+crypto.randomBytes(5).toString('hex'),status:'success',verified:true,recordedBy:q.user.id});
 r.paid=r.paid+b.amount;r.paymentStatus=r.paid>=r.total?'paid':'partial';if(r.paid>=r.total)r.balanceDue=undefined;await r.save();
 await audit(q,'payment.manual','Payment',p.id,{amount:b.amount});hooks.emit(q.hotelId,'payment.succeeded',{reservation:r.reference,amount:b.amount});s.status(201).json({payment:p,reservation:{paid:r.paid,total:r.total,paymentStatus:r.paymentStatus,owing:Math.max(0,r.total-r.paid)}})}));
api.get('/reports/overview',auth,wrap(async(q,s)=>{const t=new Date();t.setUTCHours(0,0,0,0);const e=new Date(+t+864e5),h=q.hotelId;
 const [arrivals,departures,pending,paid]=await Promise.all([D.Reservation.countDocuments({hotel:h,checkIn:{$gte:t,$lt:e},status:'confirmed'}),D.Reservation.countDocuments({hotel:h,checkOut:{$gte:t,$lt:e},status:'checked_in'}),D.Reservation.countDocuments({hotel:h,paymentStatus:{$ne:'paid'},status:{$in:['pending','confirmed']}}),
 D.Payment.aggregate([{$match:{hotel:new mongoose.Types.ObjectId(h),status:'success',createdAt:{$gte:new Date(t.getUTCFullYear(),t.getUTCMonth(),1)}}},{$group:{_id:'$source',total:{$sum:'$amount'}}}])]);
 s.json({arrivals,departures,pending,monthPayments:paid})}));
};
