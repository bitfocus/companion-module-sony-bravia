const api = require('./api.js')
const { initFeedbacks } = require('./feedbacks.js')

test('parse URI', () => {
	expect(api.parseDeviceResourceURI('extInput:hdmi?port=1')).toEqual({ kind: 'hdmi', port: 1 })
	expect(api.parseDeviceResourceURI('extInput:component?port=4')).toEqual({ kind: 'component', port: 4 })
	expect(api.parseDeviceResourceURI('foo:component?port=4')).toEqual(undefined)
	expect(api.parseDeviceResourceURI('')).toEqual(undefined)
	expect(api.parseDeviceResourceURI(undefined)).toEqual(undefined)
})

test('offer HDMI 3 and 4 feedback when the TV reports no inputs', () => {
	const instance = { DATA: { inputs: [], input: 'extInput:hdmi?port=3' }, setFeedbackDefinitions: jest.fn() }
	api.buildInputList.call(instance)
	initFeedbacks.call(instance)

	const { currentInput } = instance.setFeedbackDefinitions.mock.calls[0][0]
	expect(currentInput.options[0].choices).toEqual(
		expect.arrayContaining([
			{ id: 'extInput:hdmi?port=3', label: 'HDMI 3' },
			{ id: 'extInput:hdmi?port=4', label: 'HDMI 4' },
		]),
	)
	expect(currentInput.callback({ options: { input: 'extInput:hdmi?port=3' } })).toBe(true)
	expect(currentInput.callback({ options: { input: 'extInput:hdmi?port=4' } })).toBe(false)
})

test('use only the inputs and labels reported by the TV when available', () => {
	const inputs = [{ uri: 'extInput:hdmi?port=3', title: 'Media player' }]
	const instance = { DATA: { inputs } }
	api.buildInputList.call(instance)

	expect(instance.CHOICES_INPUTS).toEqual([{ id: 'extInput:hdmi?port=3', label: 'Media player' }])
})
