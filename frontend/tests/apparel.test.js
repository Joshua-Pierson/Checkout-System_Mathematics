import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToCart, prepareInventory, cartTotal } from '../src/utils/cart.js';
import { cartKey, aggregateCart, selectionLineTotal, availableSelection } from '../src/utils/apparel.js';
import { calculateCart, checkout, checkoutCard, checkoutVoucher } from '../src/api.js';
const catalog = prepareInventory([{ item_id: 1006, name: 'Hoodie', unit_price: 45, category: 'apparel', stock_quantity: 6, variants: [
 {variant_id:1,item_id:1006,size:'M',color:'Navy',stock_quantity:5},
 {variant_id:2,item_id:1006,size:'L',color:'Navy',stock_quantity:1},
 {variant_id:3,item_id:1006,size:'S',color:'Red',stock_quantity:0},
]}]);
const medium = { size: 'M', color: 'Navy' }, large = { size: 'L', color: 'Navy' };
test('apparel requires a real combination and each size has its own cart identity and quantity limit', () => {
 assert.match(addToCart([],catalog,'1006').error,/Choose a size and color/);
 assert.match(addToCart([],catalog,'1006',{size:'M',color:'Red'}).error,/Choose/);
 assert.match(addToCart([],catalog,'1006',{size:'S',color:'Red'}).error,/Only 0/);
 const first=addToCart([],catalog,'1006',medium).cart;
 const second=addToCart(first,catalog,'1006',large).cart;
 assert.equal(first[0].quantity,1);
 assert.equal(second.length,2);
 assert.notEqual(cartKey(second[0]),cartKey(second[1]));
 assert.match(addToCart(second,catalog,'1006',large).error,/Only 1/);
 assert.equal(availableSelection(second,catalog[0],large),false);
 assert.equal(availableSelection(second,catalog[0],medium),true);
 assert.equal(addToCart(second,catalog,'1006',medium).cart[0].quantity,2);
});
test('request lines preserve variants and duplicate selections merge only within that variant',()=>{
 const cart=[{...catalog[0],...medium,variant_id:1,quantity:1},{...catalog[0],...large,variant_id:2,quantity:1},{...catalog[0],...medium,variant_id:1,quantity:2}];
 assert.deepEqual(aggregateCart(cart),[{item_id:1006,quantity:3,variant_id:1},{item_id:1006,quantity:1,variant_id:2}]);
 assert.equal(selectionLineTotal(cart,cart[1],4500),4500);
 assert.equal(cartTotal(cart),18000);
});
test('calculation, cash, card and voucher checkout send separate variant IDs',async()=>{
 const original=globalThis.fetch;
 let calls=0;
 globalThis.fetch=async(_url,options)=>{
  const body=JSON.parse(options.body);
  assert.deepEqual(body.items||body.cart,[{item_id:1006,quantity:1,variant_id:1},{item_id:1006,quantity:1,variant_id:2}]);
  calls++;
  return {ok:true,json:async()=>({status:'success'})};
 };
 try{
  const cart=[{...catalog[0],...medium,variant_id:1,quantity:1},{...catalog[0],...large,variant_id:2,quantity:1}];
  await calculateCart(cart,'',undefined,''); await checkout(cart,200,'','');
  await checkoutCard(cart,'4242424242424242','','');
  await checkoutVoucher(cart,'VOUCHER-123456','10001','','REQ',90);
  assert.equal(calls,4);
 }finally{globalThis.fetch=original;}
});
test('missing variants never fall back to guessed options and invalid variant data is rejected',()=>{
 const absent=prepareInventory([{item_id:1,name:'Hoodie',unit_price:45,category:'apparel',stock_quantity:5}]);
 assert.match(addToCart([],absent,'1',medium).error,/Choose/);
 const raw={item_id:1,name:'Hoodie',unit_price:45,category:'apparel',stock_quantity:5};
 assert.throws(()=>prepareInventory([{...raw,variants:[{item_id:2,variant_id:1,size:'M',color:'Navy',stock_quantity:5}]}]),/Invalid apparel variants/);
});
