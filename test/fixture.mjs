import fs from 'node:fs';
export function createDesktopReleaseEvents(file) {
  return (req,res) => {
    res.writeHead(200, {'Content-Type':'text/event-stream'});
    let last;
    function send(){
      try{
        const {schema,version}=JSON.parse(fs.readFileSync(file));
        if(schema===1 && version && last!==version){
          res.write('event: release\ndata: '+JSON.stringify({version})+'\n\n');
          last=version;
        }
      }catch{}
    }
    send();
    const timer=setInterval(send,40);
    res.on('close',()=>clearInterval(timer));
  }
}
