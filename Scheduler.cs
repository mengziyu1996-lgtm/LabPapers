using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows;

partial class Reader {
    internal static EventWaitHandle delivered,requested;
    static string WindowKey {get{return Personal?@"Local\MaterialsDaily_cn_62ec9":@"Local\LabPapers_jp_302da";}}
    class DailyResult {
        public string day,folder,finished,error;
        public int code,articles,pdfs;
        public bool cached;
    }
    static string DailyStatus { get {return Path.Combine(Data,"last-scheduled.json");} }
    // The task must finish independently of the lifetime of the WPF reader.
    static int RunScheduled(){
        DateTime start=DateTime.Now;
        if(start.DayOfWeek==DayOfWeek.Saturday||start.DayOfWeek==DayOfWeek.Sunday||start.Hour<12)return 0;
        Directory.CreateDirectory(Data);
        var cfg=LoadConfig();
        var result=new DailyResult{day=Current(),code=1,error=""};
        result.folder=result.day+(String.IsNullOrEmpty(cfg.profile)?"":"_"+cfg.profile);
        string folder=Path.Combine(Data,result.folder),index=Path.Combine(folder,"issue.json");
        result.cached=File.Exists(index);
        try{
            using(var p=Process.Start(Node("main.mjs daily"))){
                var output=p.StandardOutput.ReadToEndAsync();
                var errors=p.StandardError.ReadToEndAsync();
                p.WaitForExit();
                output.Wait();
                if(p.ExitCode!=0){
                    string problem=errors.Result.Trim();
                    throw new Exception(problem.Length>0?problem:L(cfg.language,"処理が終了しました。コード ","后台程序退出，代码 ")+p.ExitCode);
                }
            }
            var report=json.Deserialize<Issue>(File.ReadAllText(index));
            string md=Path.Combine(folder,report.language=="ja"?"レポート.md":"日报.md");
            if(report.day!=result.day||report.items==null||report.items.Length<2||
               !File.Exists(md)||new FileInfo(md).Length==0)
                throw new Exception(L(cfg.language,"本日のレポートが見つからないか、不完全です。","未找到完整的当日日报。"));
            result.articles=report.items.Length;
            result.pdfs=report.items.Count(p=>!String.IsNullOrEmpty(p.pdf)&&
                p.pdf==Path.GetFileName(p.pdf)&&File.Exists(Path.Combine(folder,p.pdf)));
            result.code=0;
        }catch(Exception e){result.error=e.Message;}
        result.finished=DateTimeOffset.Now.ToString("o");
        string temp=DailyStatus+".new";
        File.WriteAllText(temp,json.Serialize(result),new UTF8Encoding(false));
        if(File.Exists(DailyStatus))File.Replace(temp,DailyStatus,null);else File.Move(temp,DailyStatus);
        EventWaitHandle receiver;
        if(EventWaitHandle.TryOpenExisting(WindowKey+"_report",out receiver)){
            using(receiver){receiver.Set();}
        }else{
            Process.Start(new ProcessStartInfo(Path.Combine(Root,Personal?"MaterialsDaily.exe":"LabPapers.exe"),"--show-result"){
                WorkingDirectory=Root,UseShellExecute=true
            });
        }
        return result.code;
    }

    // A pending signal stays set until the user leaves Settings.
    void PresentScheduled(){
        try{
            var r=json.Deserialize<DailyResult>(File.ReadAllText(DailyStatus));
            if(r.day!=Current())return;
            if(r.code!=0){
                state.Text=T("自動検索に失敗しました。","自动检索失败。")+r.error;
                state.ToolTip=state.Text;Alert(state.Text);return;
            }
            Reload();
            if(!r.cached)Alert(T("本日の論文 ","今日推荐 ")+r.articles+T(" 本、PDF "," 篇，PDF ")+r.pdfs+T(" 件"," 份"));
        }catch(Exception e){state.Text=e.Message;state.ToolTip=state.Text;}
    }
}
