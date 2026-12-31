const { InstanceStatus } = require('@companion-module/base')
const entities = require('entities')

const Client = require('node-rest-client').Client

const UNREACHABLE_ERROR_CODES = new Set(['EHOSTUNREACH', 'ENETUNREACH', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTDOWN'])

function isUnreachableError(error) {
	if (!error) {
		return false
	}

	if (error.code && UNREACHABLE_ERROR_CODES.has(error.code)) {
		return true
	}

	const errorString = error.toString()
	for (const code of UNREACHABLE_ERROR_CODES) {
		if (errorString.includes(code)) {
			return true
		}
	}

	return false
}

module.exports = {
	initConnection: function () {
		let self = this

		self.updateStatus(InstanceStatus.Connecting)

		self.endpointErrors = {}
		self.inputsLoaded = false
		self.appsLoaded = false
		self.DATA.powerState = false

		self.getInformation()
		self.setupInterval()
	},

	setupInterval: function () {
		let self = this

		self.stopInterval()

		if (self.config.polling !== undefined && self.config.polling && self.config.interval > 0) {
			self.INTERVAL = setInterval(self.getInformation.bind(self), self.config.interval)
			self.log('info', 'Starting Update Interval: Every ' + self.config.interval + 'ms')
		}
	},

	stopInterval: function () {
		let self = this

		if (self.INTERVAL !== null) {
			self.log('info', 'Stopping Update Interval.')
			clearInterval(self.INTERVAL)
			self.INTERVAL = null
		}
	},

	getInformation: async function () {
		let self = this

		self.sendCommand('system', 'getPowerStatus', {}, 'power')

		if (self.DATA.powerState) {
			self.getDeviceDetails()
		}
	},

	getDeviceDetails: function () {
		let self = this

		self.sendCommand('audio', 'getVolumeInformation', {}, 'volume')
		self.sendCommand('avContent', 'getPlayingContentInfo', {}, 'input')
		self.sendCommand('appControl', 'getWebAppStatus', {}, 'webapp')
	},

	handleCommandSuccess: function (service, method) {
		let self = this

		if (!self.endpointErrors) {
			return
		}

		const key = `${service}/${method}`
		if (self.endpointErrors[key]) {
			delete self.endpointErrors[key]
			if (Object.keys(self.endpointErrors).length === 0) {
				self.log('info', 'Connection restored.')
			}
		}
	},

	handleCommandError: function (service, method, error, request = undefined) {
		let self = this

		if (!self.endpointErrors) {
			self.endpointErrors = {}
		}

		const key = `${service}/${method}`
		const errorString = error.toString()
		const alreadyActive = Object.values(self.endpointErrors).includes(errorString)
		const unreachable = isUnreachableError(error)

		self.endpointErrors[key] = errorString

		if (unreachable && request === 'power' && self.DATA.powerState) {
			self.DATA.powerState = false
			self.checkFeedbacks()
			self.checkVariables()
		}

		if (!alreadyActive) {
			const status = unreachable ? InstanceStatus.ConnectionFailure : InstanceStatus.UnknownError
			self.updateStatus(status, 'Failed to send command: ' + errorString)
			self.log('error', `Error Sending Command (${key}): ${errorString}`)
		} else if (self.config.verbose) {
			self.log('debug', `Repeated error sending command (${key}): ${errorString}`)
		}
	},

	sendCommand: function (service, method, params, request = undefined) {
		let self = this

		let cmdObj = {}
		cmdObj.method = method
		cmdObj.version = '1.0'
		cmdObj.id = 1
		if (JSON.stringify(params) == '{}') {
			cmdObj.params = []
		} else {
			cmdObj.params = [params]
		}

		if (self.config.psk !== undefined && self.config.psk !== '') {
			if (self.config.verbose) {
				self.log('debug', `Sending command (${service}/${method}): ${JSON.stringify(cmdObj)}`)
			}

			let args = {
				data: cmdObj,
				headers: {
					'Content-Type': 'application/json',
					'X-Auth-PSK': self.config.psk,
				},
			}

			let client = new Client()

			client
				.post(`http://${self.config.host}/sony/${service}`, args, function (data, response) {
					//do something with response
					try {
						if (response.statusCode == 200) {
							self.handleCommandSuccess(service, method)
							if (request === 'power' || !self.endpointErrors || Object.keys(self.endpointErrors).length === 0) {
								self.updateStatus(InstanceStatus.Ok)
							}
							if (request) {
								if (data.result) {
									switch (request) {
										case 'allinputs':
											self.DATA.inputs = data.result[0]
											self.inputsLoaded = true
											self.buildInputList()
											self.initFeedbacks()
											self.initPresets()
											break
										case 'allapps':
											self.DATA.apps = data.result[0]
											self.appsLoaded = true
											self.buildAppList()
											self.initPresets()
											break
										case 'power': {
											const wasPoweredOn = self.DATA.powerState
											self.DATA.powerState = data.result[0].status === 'active'
											if (self.DATA.powerState && !wasPoweredOn) {
												if (!self.inputsLoaded) {
													self.sendCommand('avContent', 'getCurrentExternalInputsStatus', {}, 'allinputs')
												}
												if (!self.appsLoaded) {
													self.sendCommand('appControl', 'getApplicationList', {}, 'allapps')
												}
												self.getDeviceDetails()
											}
											break
										}
										case 'volume':
											self.DATA.volumeLevel = data.result[0][0].volume
											self.DATA.muteState = data.result[0][0].mute
											break
										case 'input':
											self.DATA.input = data.result[0].uri
											break
										case 'webapp':
											self.DATA.webAppState = data.result[0].active
											self.DATA.webAppUrl = data.result[0].url
											break
										default:
											break
									}
								} else {
									if (data.error && self.config.verbose) {
										//some error like display is probably off
										self.log('debug', `API error for ${service}/${method}: ${JSON.stringify(data.error)}`)
									}
								}
							}

							self.checkFeedbacks()
							self.checkVariables()
						} else {
							if (response.statusCode == 403) {
								self.updateStatus(InstanceStatus.AuthenticationFailure, 'Error 403, PSK may be incorrect.')
								self.log('error', 'PSK may be incorrect. Please check your PSK and try again.')
								self.stopInterval()
							}
						}
					} catch (error) {
						self.updateStatus(InstanceStatus.UnknownError, 'Failed to process response: ' + error)
						self.log('error', 'Error processing response: ' + error)
						console.log(error)
						console.log(data)
					}
				})
				.on('error', function (error) {
					self.handleCommandError(service, method, error, request)
				})
		} else {
			self.updateStatus(InstanceStatus.BadConfig, 'No PSK set, not sending.')
			if (self.config.verbose) {
				self.log('debug', 'No PSK set. Not sending command.')
			}
		}
	},

	parseDeviceResourceURI: function (uri) {
		try {
			resourceURI = new URL(uri)
			if (resourceURI.protocol == 'extinput:') {
				let params = resourceURI.searchParams
				return {
					// Seemingly not URL.host!
					kind: resourceURI.pathname,
					port: parseInt(params.get('port')),
				}
			} else {
				return undefined
			}
		} catch (e) {
			// instanceof doesn't seem to work directly
			if (e.name == 'TypeError') {
				return undefined
			} else {
				throw e
			}
		}
	},

	buildInputList: function () {
		let self = this

		self.CHOICES_INPUTS = []

		for (let i = 0; i < self.DATA.inputs.length; i++) {
			let input = self.DATA.inputs[i]
			self.CHOICES_INPUTS.push({ id: input.uri, label: input.title })
		}
	},

	buildAppList: function () {
		let self = this

		self.CHOICES_APPS = []

		for (let i = 0; i < self.DATA.apps.length; i++) {
			let app = self.DATA.apps[i]
			self.CHOICES_APPS.push({ id: app.uri, label: entities.decodeHTML(app.title) })
		}
	},
}
