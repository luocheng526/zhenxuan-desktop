const {Readable} = require('node:stream');

function createUpdateFetch(net) {
  return (url,options={}) => {
    if(options.redirect!=='manual') return net.fetch(url,options);
    // Electron net.fetch cancels manual redirects. Expose each redirect to the
    // update policy before issuing the next request, without forwarding cookies.
    return new Promise((resolve,reject)=>{
      const request=net.request({url,method:'GET',redirect:'manual',credentials:'omit',useSessionCookies:false,cache:'no-store'});
      for (const [name, value] of Object.entries(options.headers || {})) request.setHeader(name, value);
      let response;
      function detachAbort() {
        options.signal?.removeEventListener('abort',abort);
      }
      function fail(error) {
        detachAbort();
        response?.destroy(error);
        reject(error);
      }
      function abort() {
        fail(options.signal?.reason || new Error('Download cancelled'));
        request.abort();
      }
      request.on('error',fail);
      request.on('redirect',(status,_method,next)=>{
        detachAbort();
        resolve(new Response(null,{status,headers:{location:next}}));
        request.abort();
      });
      request.on('response',message=>{
        response=message;
        // Electron can close the outbound request before receiving any data.
        // Keep timeouts active until the response body finishes or fails.
        message.once('end',detachAbort);
        message.once('error',detachAbort);
        message.on('aborted',()=>message.destroy(new Error('Download interrupted')));
        const headers=new Headers();
        for(const [key,value] of Object.entries(message.headers)) if(value!=null) headers.set(key,Array.isArray(value)?value.join(', '):String(value));
        const noBody=[204,205,304].includes(message.statusCode);
        if (noBody) detachAbort();
        resolve(new Response(noBody?null:Readable.toWeb(message),{status:message.statusCode,headers}));
      });
      if(options.signal?.aborted){abort();return;}
      options.signal?.addEventListener('abort',abort,{once:true});
      request.end();
    });
  };
}
module.exports={createUpdateFetch};
