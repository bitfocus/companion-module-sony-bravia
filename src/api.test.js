const { InstanceStatus } = require('@companion-module/base')
const api = require('./api.js')

function createMockInstance(overrides = {}) {
	return Object.assign(
		{},
		api,
		{
			config: { verbose: false },
			DATA: {
				powerState: false,
				volumeLevel: 0,
				muteState: false,
				input: '',
				inputs: [],
				webAppState: false,
				webAppUrl: '',
			},
			endpointErrors: {},
			inputsLoaded: false,
			appsLoaded: false,
			log: jest.fn(),
			updateStatus: jest.fn(),
			checkFeedbacks: jest.fn(),
			checkVariables: jest.fn(),
			sendCommand: jest.fn(),
		},
		overrides,
	)
}

test('parse URI', () => {
	expect(api.parseDeviceResourceURI('extInput:hdmi?port=1')).toEqual({ kind: 'hdmi', port: 1 })
	expect(api.parseDeviceResourceURI('extInput:component?port=4')).toEqual({ kind: 'component', port: 4 })
	expect(api.parseDeviceResourceURI('foo:component?port=4')).toEqual(undefined)
	expect(api.parseDeviceResourceURI('')).toEqual(undefined)
	expect(api.parseDeviceResourceURI(undefined)).toEqual(undefined)
})

test('getInformation polls only power when TV is off', async () => {
	const instance = createMockInstance({ DATA: { powerState: false } })

	await instance.getInformation()

	expect(instance.sendCommand).toHaveBeenCalledTimes(1)
	expect(instance.sendCommand).toHaveBeenCalledWith('system', 'getPowerStatus', {}, 'power')
})

test('getInformation polls all status endpoints when TV is on', async () => {
	const instance = createMockInstance({ DATA: { powerState: true } })

	await instance.getInformation()

	expect(instance.sendCommand).toHaveBeenCalledTimes(4)
	expect(instance.sendCommand).toHaveBeenCalledWith('system', 'getPowerStatus', {}, 'power')
	expect(instance.sendCommand).toHaveBeenCalledWith('audio', 'getVolumeInformation', {}, 'volume')
	expect(instance.sendCommand).toHaveBeenCalledWith('avContent', 'getPlayingContentInfo', {}, 'input')
	expect(instance.sendCommand).toHaveBeenCalledWith('appControl', 'getWebAppStatus', {}, 'webapp')
})

test('handleCommandError deduplicates repeated errors and logs debug in verbose mode', () => {
	const instance = createMockInstance()
	const error = Object.assign(new Error('connect EHOSTUNREACH 192.168.0.10:80'), { code: 'EHOSTUNREACH' })

	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	instance.handleCommandError('audio', 'getVolumeInformation', error, 'volume')

	expect(instance.updateStatus).toHaveBeenCalledTimes(1)
	expect(instance.updateStatus).toHaveBeenCalledWith(
		InstanceStatus.ConnectionFailure,
		'Failed to send command: ' + error.toString(),
	)
	expect(instance.log).toHaveBeenCalledTimes(1)
	expect(instance.log).toHaveBeenCalledWith(
		'error',
		'Error Sending Command (system/getPowerStatus): ' + error.toString(),
	)

	instance.config.verbose = true
	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	expect(instance.log).toHaveBeenCalledTimes(2)
	expect(instance.log).toHaveBeenCalledWith(
		'debug',
		'Repeated error sending command (system/getPowerStatus): ' + error.toString(),
	)
})

test('handleCommandError resets powerState only for power request unreachable errors', () => {
	const instance = createMockInstance({ DATA: { powerState: true } })
	const error = Object.assign(new Error('connect EHOSTUNREACH 192.168.0.10:80'), { code: 'EHOSTUNREACH' })

	instance.handleCommandError('audio', 'getVolumeInformation', error, 'volume')
	expect(instance.DATA.powerState).toBe(true)
	expect(instance.checkFeedbacks).not.toHaveBeenCalled()

	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	expect(instance.DATA.powerState).toBe(false)
	expect(instance.checkFeedbacks).toHaveBeenCalledTimes(1)
	expect(instance.checkVariables).toHaveBeenCalledTimes(1)
})

test('handleCommandSuccess logs recovery and allows future errors to be logged', () => {
	const instance = createMockInstance()
	const error = Object.assign(new Error('connect EHOSTUNREACH 192.168.0.10:80'), { code: 'EHOSTUNREACH' })

	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	instance.handleCommandSuccess('system', 'getPowerStatus')

	expect(instance.log).toHaveBeenCalledWith('info', 'Connection restored.')

	instance.handleCommandError('system', 'getPowerStatus', error, 'power')
	expect(instance.log).toHaveBeenCalledTimes(3)
	expect(instance.log).toHaveBeenLastCalledWith(
		'error',
		'Error Sending Command (system/getPowerStatus): ' + error.toString(),
	)
})

test('handleCommandError logs when a different error occurs', () => {
	const instance = createMockInstance()
	const error1 = Object.assign(new Error('connect EHOSTUNREACH 192.168.0.10:80'), { code: 'EHOSTUNREACH' })
	const error2 = Object.assign(new Error('connect ECONNREFUSED 192.168.0.10:80'), { code: 'ECONNREFUSED' })

	instance.handleCommandError('system', 'getPowerStatus', error1, 'power')
	instance.handleCommandError('system', 'getPowerStatus', error2, 'power')

	expect(instance.log).toHaveBeenCalledTimes(2)
	expect(instance.log).toHaveBeenLastCalledWith(
		'error',
		'Error Sending Command (system/getPowerStatus): ' + error2.toString(),
	)
})
