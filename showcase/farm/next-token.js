var tokens = (output.keepsnappyTokens || {})[JOURNEY] || []
var iterations = output.keepsnappyIterations || {}
var index = iterations[JOURNEY] || 0
if (!tokens[index] || !output.keepsnappyLinkArgs) {
  var message = 'Missing KeepSnappy farm token or link settings for ' + JOURNEY
  throw new Error(message)
}
output.keepsnappyToken = encodeURIComponent(tokens[index])
iterations[JOURNEY] = index + 1
output.keepsnappyIterations = iterations
