// Netlify-signature serverless function
exports.handler = async function(event, context) {
  const name = event.queryStringParameters.name || "World";
  const customEnvVar = process.env.TEST_SECRET || "Not Configured";
  
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*"
    },
    body: JSON.stringify({
      message: `Hello ${name} from Project Phoenix Serverless!`,
      timestamp: new Date().toISOString(),
      customEnvVar: customEnvVar,
      requestId: context.awsRequestId
    })
  };
};
