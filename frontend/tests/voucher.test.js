import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approveVoucher, checkoutVoucher } from '../src/api.js';
import { voucherAttempt, clearVoucherAttempt, hasPendingVoucherAttempt, pendingVoucherQuote } from '../src/utils/voucherAttempt.js';
function storage() {
 const data=new Map();
 return {getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key),data};
}
const payload={cart:[{item_id:1007,quantity:2}],student_id:'10001',employee_id:'',voucher_code:'PRIVATE-VOUCHER-CODE-12345'};
test('approval requests the split before collecting a payment method', async () => {
 const original = globalThis.fetch;
 globalThis.fetch = async (url, options) => {
  assert.equal(url, 'http://localhost:5001/api/checkout/voucher/approve');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), {
   ...payload, staff_id: 'STAFF01', pin: '1234', expected_total: 22,
  });
  return { ok: true, json: async () => ({ status: 'success', voucher_amount: 5, remaining_due: 17 }) };
 };
 try {
  const result = await approveVoucher([{ code: '1007', quantity: 2 }], payload.voucher_code, '10001', '', 22, { staff_id: 'STAFF01', pin: '1234' });
  assert.equal(result.remaining_due, 17);
 } finally { globalThis.fetch = original; }
});
test('voucher checkout sends code, student, server quote and retry ID, never a client debit amount',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'http://localhost:5001/api/checkout/voucher');
  assert.equal(options.method,'POST');
  assert.deepEqual(JSON.parse(options.body),{cart:[{item_id:1007,quantity:2}],voucher_code:'PRIVATE-VOUCHER-CODE-12345',student_id:'10001',employee_id:'',request_id:'REQ',expected_total:22});
  return {ok:true,json:async()=>({status:'success',voucher_remaining:78})};
 };
 try{assert.equal((await checkoutVoucher([{code:'1007',quantity:2}],payload.voucher_code,'10001','','REQ',22)).voucher_remaining,78);}
 finally{globalThis.fetch=original;}
});
test('voucher retries reuse the same request ID without storing the voucher secret',async()=>{
 const saved=storage();
 const first=await voucherAttempt(payload,saved);
 assert.equal(await voucherAttempt(payload,saved),first);
 assert.equal(hasPendingVoucherAttempt(saved),true);
 assert.doesNotMatch([...saved.data.values()].join(''),/PRIVATE-VOUCHER/);
 assert.equal(clearVoucherAttempt(saved),true);
 assert.equal(hasPendingVoucherAttempt(saved),false);
 assert.notEqual(await voucherAttempt(payload,saved),first);
});
test('unconfirmed payment blocks a different voucher or different cart',async()=>{
 const saved=storage();
 await voucherAttempt(payload,saved);
 await assert.rejects(voucherAttempt({...payload,voucher_code:'OTHER-VOUCHER-CODE'},saved),/different voucher payment/);
 await assert.rejects(voucherAttempt({...payload,cart:[{item_id:1007,quantity:3}]},saved),/different voucher payment/);
});
test('reordered cart lines can retry the same payment',async()=>{
 const saved=storage();
 const data={...payload,cart:[{item_id:1007,quantity:2},{item_id:1008,quantity:1}]};
 const first=await voucherAttempt(data,saved);
 assert.equal(await voucherAttempt({...data,cart:[...data.cart].reverse()},saved),first);
});
test('voucher decline exposes error code and status so the UI can safely retry',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>({ok:false,status:402,json:async()=>({status:'error',message:'Insufficient voucher balance.',code:'INSUFFICIENT_VOUCHER_BALANCE'})});
 try{await assert.rejects(checkoutVoucher([],payload.voucher_code,'10001','','REQ',22),e=>e.status===402&&e.code==='INSUFFICIENT_VOUCHER_BALANCE');}
 finally{globalThis.fetch=original;}
});


test('voucher API forwards staff approval and cash/card split payment details', async () => {
 const original = globalThis.fetch;
 try {
  for (const second of [{method:'cash',cash_tendered:30}, {method:'card',card_number:'4242424242424242'}]) {
   globalThis.fetch = async (_url, options) => {
    const body=JSON.parse(options.body);
    assert.equal(body.staff_id,'STAFF01');
    assert.equal(body.pin,'1234');
    assert.equal(body.expected_voucher_amount,5);
    assert.deepEqual(body.second_payment,second);
    return {ok:true,json:async()=>({status:'success'})};
   };
   await checkoutVoucher([],payload.voucher_code,'10001','','REQ',22,{staff_id:'STAFF01',pin:'1234'},second,5);
  }
 } finally {globalThis.fetch=original;}
});
test('pending split payment pins payment details and approver without storing credentials',async()=>{
 const saved=storage();
 const quote = { total: 22, voucherAmount: 5 };
 const data={...payload,staff_id:'STAFF01',pin:'SECRET-PIN',second_payment:{method:'card',card_number:'4242424242424242'},quote};
 const first=await voucherAttempt(data,saved);
 assert.equal(await voucherAttempt({...data,pin:'CORRECTED-PIN',quote:undefined},saved),first);
 assert.deepEqual(pendingVoucherQuote(saved), quote);
 await assert.rejects(voucherAttempt({...data,staff_id:'STAFF02'},saved),/different voucher payment/);
 await assert.rejects(voucherAttempt({...data,second_payment:{method:'cash',cash_tendered:30}},saved),/different voucher payment/);
 assert.doesNotMatch([...saved.data.values()].join(''),/SECRET-PIN|STAFF01|4242424242424242|PRIVATE-VOUCHER/);
});
