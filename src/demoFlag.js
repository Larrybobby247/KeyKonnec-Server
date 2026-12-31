// Tells the mail, WhatsApp and webhook helpers that a hotel is a demo environment, so they stay silent for it.
// Demo hotels never send email, never send WhatsApp messages, never consume credits and never call webhooks.
const {Hotel}=require('./models');
const cache=new Map(),TTL=10000;
exports.remember=id=>{if(id)cache.set(String(id),{v:true,t:Date.now()})};
exports.forget=id=>{if(id)cache.delete(String(id))};
exports.isDemo=async id=>{if(!id)return false;const k=String(id),c=cache.get(k);if(c&&Date.now()-c.t<TTL)return c.v;
 let v=false;try{v=!!(await Hotel.exists({_id:k,isDemo:true}))}catch{}cache.set(k,{v,t:Date.now()});if(cache.size>5000)cache.clear();return v};
