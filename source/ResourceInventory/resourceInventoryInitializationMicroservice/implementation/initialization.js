const axios = require('axios');

var releaseName = process.env.RELEASE_NAME; 
var componentName = process.env.COMPONENT_NAME; 
// Base URL of the TMF639 API whose /hub the metrics listener registers on; the chart sets
// one of them (v4 when the component has v4, v5 when it has v5 only). The default is the
// v4 service in the same release.
var apiUrl = process.env.TMF639_V4_API_URL || process.env.TMF639_V5_API_URL ||
  'http://' + releaseName + '-resourceinventoryapiv4:8080/' + componentName + '/tmf-api/resourceInventoryManagement/v4';

const metricsEventListner = {
  callback: "http://" + componentName + "-sm:4000/listener"
}
// A v5 hub (v5-only component) needs the Hub_FVO @type; a v4 hub takes the callback alone.
if (!process.env.TMF639_V4_API_URL && process.env.TMF639_V5_API_URL) metricsEventListner['@type'] = 'Hub';

const delay = ms => new Promise(res => setTimeout(res, ms));

const createMetricsEventListner = async () => {
  var complete = false;

  while (complete == false) {
    try {
        await delay(5000);  // retry every 5 seconds
        const url = apiUrl + '/hub';
        console.log('POSTing listner with callback ',metricsEventListner, ' to: ', url);
        const res = await axios.post(
          url, 
          metricsEventListner,
          {timeout: 10000});
        console.log(`Status: ${res.status}`);
        console.log('Body: ', res.data);
        complete = true;
        
        console.log('Telling Istio were finished');
        const res2 = await axios.post(
          'http://127.0.0.1:15020/quitquitquit', 
          {},
          {timeout: 10000});

        process.exit(0);
    } catch (err) {
      console.log('Initialization failed - retrying in 5 seconds');
    }
  }
};

createMetricsEventListner();
