import {defineFeedTour} from '../lib/journey.js'
import {applySettings} from '../lib/session.js'

describe('feed-tour', () => {
  before(applySettings)
  defineFeedTour({farm: false})
})
