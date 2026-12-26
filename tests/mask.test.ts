import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropIdNumbers, findContacts, givesContact, maskEmail, maskPhone, normalisePhone, swapContacts, withoutContacts } from '../src/core/mask.ts';

const phones = (text: string) => findContacts(text).filter((c) => c.kind === 'phone').map((c) => c.value);
/** The same two steps, in the same order, as every message goes through before it is saved. */
const saved = (text: string) => dropIdNumbers(swapContacts(text, (c) => `<${c.kind}>`));

test('finds a mobile number however it is typed', () => {
  for (const text of ['9876543210', '98765 43210', '987-654-3210', '+91 98765 43210', '+919876543210', '919876543210', '09876543210', '0091 98765 43210', '9 8 7 6 5 4 3 2 1 0', '9876.543.210', '(98765) 43210', '९८७६५ ४३२१०', '98 76 54 32 10']) {
    assert.deepEqual(phones(text), ['+919876543210'], text);
    assert.equal(saved(`call ${text} ok`).replaceAll('(', ''), 'call <phone> ok', text);
  }
});

test('finds landlines and numbers from other countries', () => {
  assert.deepEqual(phones('Home is 011-2345 6789'), ['+911123456789']);
  assert.deepEqual(phones('Papa is in Dubai, +971 50 123 4567'), ['+971501234567']);
  assert.deepEqual(phones('+1 (415) 555-2671'), ['+14155552671']);
  assert.deepEqual(phones('Home is 11 2345 6789'), ['+911123456789'], 'without its 0');
});

test('hides any other ten digits, unless the words before them say what they are', () => {
  for (const text of ['1234567890', '12345 67890', '00000 22334', 'call 0000000001']) assert.equal(phones(text).length, 1, text);
  assert.deepEqual(phones('My application number is 9876543210'), ['+919876543210'], 'it could still be a mobile');
});

test('leaves other numbers alone', () => {
  for (const text of ['My marks are 92 88 91 76 85', '92 88 91 76 85 in 5 subjects', '₹1,45,000 a year', 'Roll no 20261234', 'Batch 2026-2030', 'Order 98765432101234567', 'PIN 226001', 'Visit on 05-01-2027 100 seats', 'Free on 2027-01-05 10 am', 'Paid, UPI ref 412345678901', 'My application number is 2635101234', 'Marks 45 67 89 90 78']) {
    assert.equal(saved(text), text);
  }
});

test('finds emails', () => {
  assert.deepEqual(findContacts('write to Aditi.S+form@Gmail.com, thanks').map((c) => c.value), ['aditi.s+form@gmail.com']);
});

test('swaps several contacts in one message and keeps the words around them', () => {
  assert.equal(saved('Papa 98765 43210, Mummy 91234 56789, mail a@b.in ok'), 'Papa <phone>, Mummy <phone>, mail <email> ok');
});

test('drops Aadhaar and card numbers before anything is saved', () => {
  assert.equal(saved('my aadhaar is 2345 6789 0123 ok'), 'my aadhaar is [ID number removed] ok');
  assert.equal(saved('२३४५ ६७८९ ०१२३'), '[ID number removed]');
  assert.equal(saved('999941057058'), '[ID number removed]', "UIDAI's own test number, written as one");
  assert.equal(saved('card 4111 1111 1111 1111, 12/28'), 'card [card number removed], 12/28');
  assert.equal(saved('4111111111111111'), '[card number removed]');
});

test('takes a number or email out of a name', () => {
  assert.equal(withoutContacts('Riya 98765 43210'), 'Riya');
  assert.equal(withoutContacts('riya.s@gmail.com'), '');
  assert.equal(withoutContacts('Aditi Sharma'), 'Aditi Sharma');
});

test('staff cannot send a contact in disguise', () => {
  for (const text of [
    '98765 43210', '98 76 54 32 10 are my marks', '98765*43210', '9_8_7_6_5_4_3_2_1_0', '9, 8, 7, 6, 5, 4, 3, 2, 1, 0', 'nine eight seven six five four three two one zero',
    'nine eight double seven 6 five four 3 two one', 'nau aath saat chhe paanch chaar teen do ek shunya', 'priya dot n at gmail dot com', 'priya at gmail.com', 'https://wa.me/message/ABC', 'priya@tamarind.example', '1234567890', '1, 2, 3, 4, 5, 6, 7, 8, 9, 0',
  ]) assert.equal(givesContact(text), true, text);
  for (const text of [
    'Fees are ₹72,500 now and ₹72,500 in July', 'Four instalments of 36250, 36250, 36250 and 36250', 'Come between 10 and 5, two or three days before', 'You scored 88% in 5 subjects', 'We start on 05-01-2027 at 10.30 am', 'Your application number is 2635101234',
    'I am at campus. In case you are late, tell me', 'Do one thing, send the marksheet',
  ]) assert.equal(givesContact(text), false, text);
});

test('masks show enough to recognise, not enough to dial', () => {
  assert.equal(maskPhone('+919876543210'), '+91 ••••• ••210');
  assert.equal(maskEmail('aditi@gmail.com'), 'a••••@gmail.com');
  assert.equal(maskEmail('aditi@sharma-family.in'), 'a••••@••••.in');
});

test('reads Indian numbers in every common form', () => {
  assert.equal(normalisePhone('098765 43210'), '+919876543210');
  assert.equal(normalisePhone('12345'), null);
});
