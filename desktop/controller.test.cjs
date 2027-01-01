const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chooseController, controllerCandidate } = require('./controller.cjs');

const right = { name: 'Joy-Con (R)', vendorId: 0x057e, productId: 0x2007, deviceId: 'right' };
const pad = { name: 'Compatible&\nSwitch', vendorId: 1234, productId: 1, deviceId: 'pad',
  collections: [{ usagePage: 1, usage: 5 }] };
const keyboard = { ...pad, deviceId: 'keyboard', collections: [{ usagePage: 1, usage: 6 }] };
const left = { ...right, deviceId: 'left', productId: 0x2006, collections: pad.collections };

test('HID dialog filters keyboards and left controllers and defaults to cancel', async () => {
  assert.ok(controllerCandidate(right));
  assert.ok(controllerCandidate(pad));
  assert.ok(!controllerCandidate(keyboard));
  assert.ok(!controllerCandidate(left));
  assert.ok(!controllerCandidate({ ...pad, name: 'Joy-Con (L)' }));
  const device = await chooseController({
    devices: [keyboard, left, right, pad], trusted: () => true,
    prompt: async options => {
      assert.equal(options.buttons.length, 3);
      assert.equal(options.cancelId, 2);
      assert.equal(options.defaultId, options.cancelId);
      assert.doesNotMatch(options.buttons[1], /[\n&]/);
      return { response: 1 };
    },
  });
  assert.equal(device, 'pad');
});

test('no permission granted on cancel, invalid selection, no compatible devices or navigation', async () => {
  const deny = () => assert.fail('unexpected device prompt');
  assert.equal(await chooseController({ devices: [keyboard], trusted: () => true, prompt: deny }), undefined);
  assert.equal(await chooseController({ devices: [right], trusted: () => false, prompt: deny }), undefined);
  for (const response of [1, -1, 3]) {
    const result = await chooseController({ devices: [right], trusted: () => true, prompt: async () => ({ response }) });
    assert.equal(result, undefined);
  }
  let active = true;
  assert.equal(await chooseController({
    devices: [right], trusted: () => active, prompt: async () => { active = false; return { response: 0 }; },
  }), undefined);
});

test('packaged app includes the WebHID chooser and isolated preload', () => {
  const files = require('./package.json').build.files;
  for (const name of ['main.cjs','controller.cjs','preload.cjs']) assert.ok(files.includes(name));
});
