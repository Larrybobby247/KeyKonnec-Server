// Excel (.xlsx) report downloads: sales and guests. Every paid plan may download them (feature: excel_reports).
// The workbook is built here with Node's own zlib, so the server needs no extra package for Excel files.
const zlib=require('zlib'),D=require('./models');
const day=x=>x?new Date(x).toISOString().slice(0,10):'',MONEY='#,##0.00';
const howPaid=p=>p.source==='platform'?'Online (Paystack)':({cash:'Manual: cash',bank_transfer:'Manual: bank transfer',card:'Manual: card',online:'Manual: online payment',other:'Manual: other'}[p.method]||'Manual: '+(p.method||'other'));
const SRC={online:'Website',phone:'Phone',walk_in:'Walk-in',whatsapp:'WhatsApp',email:'Email'};
const branchScope=(branches,branch)=>branch&&branches.map(String).includes(String(branch))?[String(branch)]:branches;
// ---------- minimal .xlsx writer: inline strings, a few styles, frozen header row ----------
const esc=s=>String(s==null?'':s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const colL=i=>{let s='';for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s};
const STYLES='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
 '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
 '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'+
 '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F4C5C"/><bgColor indexed="64"/></patternFill></fill></fills>'+
 '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
 '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
 '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
 '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
 '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'+
 '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'+
 '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
const sheetXml=sh=>{const cols=sh.cols.map((c,i)=>`<col min="${i+1}" max="${i+1}" width="${c.w||16}" customWidth="1"/>`).join('');
 const rows=sh.rows.map((r,ri)=>{const cells=r.map((v,ci)=>{const ref=colL(ci)+(ri+1),obj=v&&typeof v==='object',st=ri===0?1:obj?(v.bold?3:v.money?2:0):0,val=obj?v.v:v;
  return typeof val==='number'?`<c r="${ref}"${st?` s="${st}"`:''}><v>${val}</v></c>`:`<c r="${ref}"${st?` s="${st}"`:''} t="inlineStr"><is><t xml:space="preserve">${esc(val)}</t></is></c>`}).join('');return`<row r="${ri+1}"${ri===0?' ht="22" customHeight="1"':''}>${cells}</row>`}).join('');
 return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+(cols?`<cols>${cols}</cols>`:'')+`<sheetData>${rows}</sheetData></worksheet>`};
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
const crc32=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0};
const zip=files=>{const local=[],central=[];let offset=0,dosTime=0,dosDate=(0<<9)|(1<<5)|1;
 for(const f of files){const name=Buffer.from(f.name),raw=Buffer.isBuffer(f.data)?f.data:Buffer.from(f.data,'utf8'),comp=zlib.deflateRawSync(raw,{level:6}),crc=crc32(raw);
  const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x0800,6);lh.writeUInt16LE(8,8);lh.writeUInt16LE(dosTime,10);lh.writeUInt16LE(dosDate,12);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(comp.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(name.length,26);local.push(lh,name,comp);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x0800,8);ch.writeUInt16LE(8,10);ch.writeUInt16LE(dosTime,12);ch.writeUInt16LE(dosDate,14);ch.writeUInt32LE(crc,16);ch.writeUInt32LE(comp.length,20);ch.writeUInt32LE(raw.length,24);ch.writeUInt16LE(name.length,28);ch.writeUInt32LE(offset,42);central.push(ch,name);
  offset+=30+name.length+comp.length}
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,end])};
const workbook=sheets=>{const names=sheets.map((s,i)=>`<sheet name="${esc(s.name).slice(0,31)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('');
 const wb='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+names+'</sheets></workbook>';
 const rels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+`<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
 const types='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>';
 const root='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
 return zip([{name:'[Content_Types].xml',data:types},{name:'_rels/.rels',data:root},{name:'xl/workbook.xml',data:wb},{name:'xl/_rels/workbook.xml.rels',data:rels},{name:'xl/styles.xml',data:STYLES},...sheets.map((s,i)=>({name:`xl/worksheets/sheet${i+1}.xml`,data:sheetXml(s)}))])};
// A table sheet: first row is the header. cols: [{header, w}] ; rows: arrays in column order (numbers stay numbers, {money:n} and {bold:text} style a cell).
const table=(name,cols,rows)=>({name,cols,rows:[cols.map(c=>c.header),...rows]});
// A short "Item / Value" sheet placed first, so the reader sees the numbers before the detail.
const summary=(name,hotel,from,to,rows)=>{const out=[['Item','Value'],['Hotel',hotel],['Period',`${day(from)} to ${day(to)}`],['Generated',new Date().toISOString().replace('T',' ').slice(0,16)+' UTC'],[]];
 for(const r of rows){if(r.section)out.push([{v:r.section,bold:true}]);else if(r.blank)out.push([]);else out.push([r.k,r.money?{money:r.v}:r.v])}
 return{name,cols:[{header:'Item',w:46},{header:'Value',w:24}],rows:out}};

exports.sales=async({hotel,name,branches,branch,from,to})=>{
 const ids=branchScope(branches,branch),H=hotel;
 const [pays,bookings,brs,rts]=await Promise.all([
  D.Payment.find({hotel:H,branch:{$in:ids},status:'success',createdAt:{$gte:from,$lt:to}}).sort({createdAt:1}).limit(20000).populate('reservation','reference guest roomType').populate('recordedBy','name').lean(),
  D.Reservation.find({hotel:H,branch:{$in:ids},createdAt:{$gte:from,$lt:to}}).sort({createdAt:1}).limit(20000).lean(),
  D.Branch.find({hotel:H}).select('name').lean(),D.RoomType.find({hotel:H}).select('name').lean()]);
 const bn=id=>(brs.find(b=>String(b._id)===String(id))||{}).name||'',tn=id=>(rts.find(t=>String(t._id)===String(id))||{}).name||'';
 const gross=pays.reduce((t,p)=>t+(p.amount||0),0),refunded=pays.reduce((t,p)=>t+(p.refundedAmount||0),0),net=gross-refunded;
 const byPay={};pays.forEach(p=>{const k=howPaid(p);byPay[k]=(byPay[k]||0)+(p.amount-(p.refundedAmount||0))});
 const bySrc={};bookings.forEach(r=>{const k=SRC[r.source]||r.source||'Other';bySrc[k]=(bySrc[k]||0)+1});
 const live=bookings.filter(r=>r.status!=='cancelled'),bookedValue=live.reduce((t,r)=>t+(r.total||0),0),collected=live.reduce((t,r)=>t+(r.paid||0),0);
 const s1=summary('Sales summary',name,from,to,[{section:'Money collected'},{k:'Payments received',v:pays.length},{k:'Gross collected',v:gross,money:true},{k:'Refunds',v:refunded,money:true},{k:'Net collected',v:net,money:true},{blank:true},
  {section:'How the money came in'},...Object.entries(byPay).sort((a,b)=>b[1]-a[1]).map(([k,v])=>({k,v,money:true})),{blank:true},
  {section:'Bookings made in this period'},{k:'Bookings (all)',v:bookings.length},{k:'Cancelled',v:bookings.length-live.length},{k:'Value of bookings',v:bookedValue,money:true},{k:'Paid so far on these bookings',v:collected,money:true},{k:'Balance still owed',v:Math.max(0,bookedValue-collected),money:true},{blank:true},
  {section:'How they booked'},...Object.entries(bySrc).sort((a,b)=>b[1]-a[1]).map(([k,v])=>({k:k+' (bookings)',v}))]);
 const P=[['Date',12],['Reservation',16],['Guest',24],['Branch',16],['Type',12],['How paid',22],['Reference',26],['Amount (NGN)',15],['Refunded (NGN)',15],['Net (NGN)',15],['Status',12],['Verified',10],['Recorded by',18]];
 const s2=table('Payments',P.map(([h,w])=>({header:h,w})),pays.length?pays.map(p=>[day(p.createdAt),p.reservation&&p.reservation.reference||'',p.reservation&&p.reservation.guest&&p.reservation.guest.name||'',bn(p.branch),p.kind==='balance'?'Balance':'Booking',howPaid(p),p.reference,p.amount||0,p.refundedAmount||0,(p.amount||0)-(p.refundedAmount||0),p.status,p.verified?'Yes':'No',p.recordedBy&&p.recordedBy.name||'']):[['No payments in this period']]);
 const B=[['Date booked',12],['Reference',16],['Guest',24],['Email',26],['Phone',16],['Branch',16],['Room type',18],['Check-in',12],['Check-out',12],['Nights',8],['Adults',8],['Rooms',8],['Status',12],['Payment',10],['Total (NGN)',14],['Paid (NGN)',14],['Balance (NGN)',14],['How booked',14],['Channel',14],['Promo code',12],['Discount (NGN)',13],['Tax (NGN)',12]];
 const s3=table('Bookings',B.map(([h,w])=>({header:h,w})),bookings.length?bookings.map(r=>{const n=Math.max(1,Math.round((new Date(r.checkOut)-new Date(r.checkIn))/864e5));return[day(r.createdAt),r.reference,r.guest&&r.guest.name||'',r.guest&&r.guest.email||'',r.guest&&r.guest.phone||'',bn(r.branch),tn(r.roomType),day(r.checkIn),day(r.checkOut),n,r.adults||'',r.qty||1,r.status,r.paymentStatus,r.total||0,r.paid||0,Math.max(0,(r.total||0)-(r.paid||0)),SRC[r.source]||r.source||'',r.channel||'',r.promoCode||'',r.discount||0,r.tax||0]}):[['No bookings in this period']]);
 return workbook([s1,s2,s3])};

exports.guests=async({hotel,name,branches,branch,from,to})=>{
 const ids=branchScope(branches,branch),H=hotel;
 const bookings=await D.Reservation.find({hotel:H,branch:{$in:ids},createdAt:{$gte:from,$lt:to}}).sort({createdAt:1}).limit(20000).select('guest checkIn checkOut qty adults status total paid source channel marketingConsent createdAt').lean();
 const map=new Map();
 for(const r of bookings){const g=r.guest||{},key=(g.email||'').toLowerCase()||String(g.phone||'').replace(/\D/g,'')||('name:'+String(g.name||'').toLowerCase());if(!key||key==='name:')continue;
  const nights=Math.max(1,Math.round((new Date(r.checkOut)-new Date(r.checkIn))/864e5)),o=map.get(key)||{name:'',email:'',phone:'',stays:0,nights:0,adults:0,rooms:0,spent:0,due:0,first:r.checkIn,last:r.checkIn,source:r.source,consent:false};
  if(g.name)o.name=g.name;if(g.email)o.email=g.email;if(g.phone)o.phone=g.phone;o.stays++;o.nights+=nights;o.adults+=r.adults||0;o.rooms+=r.qty||1;o.spent+=r.paid||0;if(r.status!=='cancelled')o.due+=Math.max(0,(r.total||0)-(r.paid||0));
  if(new Date(r.checkIn)<new Date(o.first)){o.first=r.checkIn;o.source=r.source}if(new Date(r.checkIn)>new Date(o.last))o.last=r.checkIn;if(r.marketingConsent)o.consent=true;map.set(key,o)}
 const list=[...map.values()].sort((a,b)=>b.spent-a.spent||a.name.localeCompare(b.name)),live=bookings.filter(r=>r.status!=='cancelled');
 const s1=summary('Guest summary',name,from,to,[{section:'Guests'},{k:'Total guests',v:list.length},{k:'Repeat guests (2 or more stays)',v:list.filter(g=>g.stays>1).length},{k:'Guests who agreed to marketing',v:list.filter(g=>g.consent).length},{blank:true},
  {section:'Stays booked in this period'},{k:'Bookings (all)',v:bookings.length},{k:'Cancelled',v:bookings.length-live.length},{k:'Adults',v:live.reduce((t,r)=>t+(r.adults||0),0)},{k:'Rooms',v:live.reduce((t,r)=>t+(r.qty||1),0)},{k:'Room nights',v:live.reduce((t,r)=>t+Math.max(1,Math.round((new Date(r.checkOut)-new Date(r.checkIn))/864e5))*(r.qty||1),0)},{k:'Collected from these guests',v:list.reduce((t,g)=>t+g.spent,0),money:true},{k:'Still owed by these guests',v:list.reduce((t,g)=>t+g.due,0),money:true}]);
 const G=[['Guest',26],['Email',28],['Phone',18],['Stays',8],['Nights',8],['Adults',8],['Rooms',8],['First stay',12],['Last stay',12],['Spent (NGN)',15],['Balance due (NGN)',16],['First booking came from',20],['Marketing consent',16]];
 const s2=table('Guests',G.map(([h,w])=>({header:h,w})),list.length?list.map(g=>[g.name,g.email,g.phone,g.stays,g.nights,g.adults,g.rooms,day(g.first),day(g.last),g.spent,g.due,SRC[g.source]||g.source||'',g.consent?'Yes':'No']):[['No guests in this period']]);
 return workbook([s1,s2])};
