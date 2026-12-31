const axios = require('axios');

var releaseName = process.env.RELEASE_NAME;
var componentName = process.env.COMPONENT_NAME;

const metricsEventListener = {
  callback: 'http://' + componentName + '-sm:4000/listener'
};

const delay = ms => new Promise(res => setTimeout(res, ms));

const createMetricsEventListener = async () => {
  var complete = false;

  while (!complete) {
    try {
      await delay(5000);  // retry every 5 seconds
      const url = 'http://' + releaseName + '-svcatapi:8080/' + componentName + '/tmf-api/serviceCatalogManagement/v4/hub';
      console.log('POSTing listener with callback ', metricsEventListener, ' to: ', url);
      const res = await axios.post(url, metricsEventListener, { timeout: 10000 });
      console.log(`Status: ${res.status}`);
      console.log('Body: ', res.data);

      // During an upgrade the previous API pod can still be answering. Before chart 1.0.5 it stored
      // listeners where the current version does not read them, and gave every registration a new id.
      // The current version returns the listener that is already registered, so the id stays the same.
      const check = await axios.post(url, metricsEventListener, { timeout: 10000 });
      if (check.data.id !== res.data.id) {
        console.log('The previous API version is still answering - retrying in 5 seconds');
        continue;
      }
      complete = true;

      console.log('Telling Istio we are finished');
      await axios.post('http://127.0.0.1:15020/quitquitquit', {}, { timeout: 10000 });
      process.exit(0);
    } catch (err) {
      console.log('Initialization failed - retrying in 5 seconds');
    }
  }
};

createMetricsEventListener();
