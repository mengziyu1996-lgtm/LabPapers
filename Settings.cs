using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

class ResearchTopic {
    public string id="",name="",query="";
}
class LabSettings {
    public string language="ja",engine="auto",fromDate="",toDate="",profile="",time="12:00";
    public int months=12,count=3;
    public bool includePreprints=true,includeReviews=true,timer=false;
    public string[] databases=new[]{"OpenAlex","Europe PMC","Crossref"};
    public ResearchTopic[] topics;
    public Dictionary<string,string> models=new Dictionary<string,string>{{"codex",""},{"agy",""},{"claude",""}};
}
partial class Reader {
    static readonly bool Personal=File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"personal.mode"));
    static readonly string Data=Environment.GetEnvironmentVariable("LABPAPERS_DATA_DIR")??(Personal?Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"data"):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LabPapers"));
    static string ConfigFile {get{return Path.Combine(Data,"settings.json");}}
    static string[] dbNames={"OpenAlex","Europe PMC","Crossref"};
    static int[] spans={1,3,6,12,24,36,60};
    static JavaScriptSerializer json=new JavaScriptSerializer(){MaxJsonLength=8388608};
    LabSettings cfg;
    bool editing=false;
    string autoDay="";
    Button edit;
    Dictionary<string,string[]> catalogs=new Dictionary<string,string[]>();
    static string L(string lng,string ja,string zh){return lng=="ja"?ja:zh;}
    string T(string ja,string zh){return L(cfg.language,ja,zh);}
    string CurrentFolder(){return Current()+(String.IsNullOrEmpty(cfg.profile)?"":"_"+cfg.profile);}
    static string Hash(LabSettings x) {
        string s=json.Serialize(new{x.language,x.engine,x.models,x.months,x.count,x.fromDate,x.toDate,x.includePreprints,x.includeReviews,x.databases,x.topics});
        using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-","").Substring(0,12).ToLowerInvariant();
    }
    static ResearchTopic[] Defaults(string lang) {
        var ts=json.Deserialize<ResearchTopic[]>(File.ReadAllText(Path.Combine(Root,"themes.json")));
        if(lang=="zh")ts[0].name="RO 膜模拟";
        return ts;
    }
    static LabSettings LoadConfig(){
        if(File.Exists(ConfigFile)){
            try{var c=json.Deserialize<LabSettings>(File.ReadAllText(ConfigFile));
                if(c!=null && c.topics!=null && c.topics.Length>0 && c.topics.Length<=6 &&
                  Regex.IsMatch(c.profile??"",@"^(?:[0-9a-f]{12})?$"))return c;
            }catch{}
        }
        var x=new LabSettings{language=Personal?"zh":"ja"};
        x.topics=Defaults(x.language);
        string old=Path.Combine(Data,"engine.txt");
        if(Personal&&File.Exists(old))x.engine=File.ReadAllText(old).Trim();
        return x;
    }
    static void SaveConfig(LabSettings x){
        string tmp=ConfigFile+".new";
        File.WriteAllText(tmp,json.Serialize(x),new UTF8Encoding(false));
        if(File.Exists(ConfigFile))File.Replace(tmp,ConfigFile,null);
        else File.Move(tmp,ConfigFile);
    }
    static TextBox Field(string value,int max){
        return new TextBox{Text=value??"",MaxLength=max,FontFamily=Ui,FontSize=13,Foreground=B(Ink),Height=34,
            BorderBrush=B("#B9CECA"),Padding=new Thickness(8,0,8,0),VerticalContentAlignment=VerticalAlignment.Center};
    }
    static CheckBox Check(string s,bool value){
        return new CheckBox{Content=s,Foreground=B(Ink),IsChecked=value,VerticalContentAlignment=VerticalAlignment.Center,VerticalAlignment=VerticalAlignment.Center,
            FontSize=13,FontFamily=Ui,Margin=new Thickness(0,0,14,0)};
    }
    static Border Card(FrameworkElement child){var b=Box(child,"#FFFFFF",12,19);b.BorderBrush=B(Line);b.BorderThickness=new Thickness(1);return b;}
    static Border Gap(UIElement x,double n){return new Border{Child=x,Margin=new Thickness(n,0,0,0)};}
    ComboBox Pick(string[] names,int initial,double width){
        var c=new ComboBox();FormatCombo(c,width);c.ItemsSource=names;c.SelectedIndex=Math.Max(0,initial);return c;
    }
    static Grid Pair(UIElement a,UIElement b,double left){
        var g=Split(left);Place(g,a,0,0);Place(g,b,1,0);return g;
    }
    void Configure(){
        if(busy)return;
        editing=true;
        var draft=json.Deserialize<LabSettings>(json.Serialize(cfg));
        Form(draft);
    }
    void Form(LabSettings x){
        Func<string,string,string> l=(ja,zh)=>L(x.language,ja,zh);
        var host=new Grid{Background=B(Bg)};
        host.RowDefinitions.Add(new RowDefinition{Height=new GridLength(78)});
        host.RowDefinitions.Add(new RowDefinition{Height=new GridLength(1,GridUnitType.Star)});
        host.RowDefinitions.Add(new RowDefinition{Height=new GridLength(74)});
        var header=Split(0);
        var brand=Row();brand.Children.Add(Txt(Personal?"Materials Daily":"Lab Papers",22,"#97F0D6",true));
        brand.Children.Add(Gap(Txt(l("検索とモデルの設定","检索与模型设置"),19,"#FFFFFF",true),20));
        Place(header,brand,0,0);
        var languages=Pick(new[]{"日本語","简体中文"},x.language=="ja"?0:1,135);
        var langRow=Row();langRow.Children.Add(Txt(l("表示・翻訳言語","界面和翻译语言"),13,"#DBF2ED"));langRow.Children.Add(Gap(languages,14));
        Place(header,langRow,1,0);
        var banner=Box(header,"#113D3E",0,0);banner.Padding=new Thickness(26,0,26,0);Place(host,banner,0,0);
        var left=new StackPanel();var right=new StackPanel();
        var scope=new StackPanel();Add(scope,Txt(l("検索範囲","文献范围"),18,Ink,true));
        Add(scope,Txt(l("論文の公開日","论文发表日期"),13,Muted),13);
        var span=Pick(spans.Select(n=>l("直近 "+n+" か月","最近 "+n+" 个月")).Concat(new[]{l("期間を指定","指定日期范围")}).ToArray(),
            String.IsNullOrWhiteSpace(x.fromDate)?Array.IndexOf(spans,x.months):spans.Length,Double.NaN);
        Add(scope,span,6);
        var start=Field(x.fromDate,10);var end=Field(x.toDate,10);
        var datesRow=new StackPanel();Add(datesRow,Txt(l("開始日  /  終了日（空欄は今日）","开始日期 / 结束日期（留空表示今天）")+"  YYYY-MM-DD",12,Muted));
        Add(datesRow,Pair(start,Gap(end,8),148),4);Add(scope,datesRow,9);
        Action updateDates=()=>datesRow.Visibility=span.SelectedIndex==spans.Length?Visibility.Visible:Visibility.Collapsed;
        span.SelectionChanged+=delegate{updateDates();};updateDates();
        Add(scope,Txt(l("データベース","文献数据库"),13,Muted),14);
        var db=Row();var checks=dbNames.Select(n=>Check(n,x.databases.Contains(n))).ToArray();foreach(var cb in checks)db.Children.Add(cb);Add(scope,db,9);
        Add(scope,Txt(l("原著論文に加えて検索する文献","除研究论文外，还包括"),13,Muted),16);
        var types=Row();var pre=Check(l("プレプリント","预印本"),x.includePreprints);var rev=Check(l("総説・レビュー","综述"),x.includeReviews);
        types.Children.Add(pre);types.Children.Add(rev);Add(scope,types,9);
        var limit=Pick(new[]{l("2 本","2 篇"),l("3 本","3 篇")},x.count-2,108);
        Add(scope,Pair(Txt(l("1 回の紹介件数の上限","每期最多推荐"),13,Ink,true),limit,0),18);
        Add(left,Card(scope));
        var autoBox=new StackPanel();
        Add(autoBox,Txt(l("実行スケジュール","运行时间"),16,Ink,true));
        var auto=Check(l("月曜から金曜に自動実行","周一至周五自动运行"),x.timer);
        var clock=Field(x.time,5);clock.Width=73;
        if(!Personal){Add(autoBox,Pair(auto,clock,0),10);
            Add(autoBox,Txt(l("アプリの起動中のみ、PC の現地時刻で実行します。時刻は 24 時間表記です。","仅在应用已打开时按电脑当地时间运行。时间用 24 小时制。"),12,Muted),8);}
        else Add(autoBox,Txt(l("月曜から金曜の正午に自動実行するには、同梱の Install-WeekdayTask.ps1 で登録します。","如需周一至周五中午 12 点运行，请用随附的 Install-WeekdayTask.ps1 注册 Windows 计划任务。"),13,Muted),8);
        Add(left,Card(autoBox),13);
        var privacy=new StackPanel();
        Add(privacy,Txt(l("データの取り扱い","数据与隐私"),15,Ink,true));
        Add(privacy,Txt(l("検索語は文献データベースへ、テーマ、検索式、書誌情報、抄録、見出しと本文抜粋は選択した AI サービスへ送信します。機密情報は入力しないでください。","检索词会发往所选数据库。主题、检索式、书目信息、摘要、章节标题和正文选段会交给所用的 AI 服务。请勿输入未公开的研究资料。"),12,Muted),6);
        Add(left,Card(privacy),13);
        var topics=new StackPanel();var title=Split(0);Place(title,Txt(l("研究テーマ","研究主题"),18,Ink,true),0,0);
        var clear=Btn(l("入力をクリア","清空示例"),()=>{});
        var more=Btn(l("＋ テーマを追加","＋ 添加主题"),()=>{});
        var tools=Row();tools.Children.Add(clear);tools.Children.Add(Gap(more,8));Place(title,tools,1,0);Add(topics,title);
        Add(topics,Txt(l("最大 6 件。テーマ名は日本語でも構いません。検索には英語のキーワードを推奨します。","最多 6 个方向。名称可以用中文，检索词推荐使用英文。"),13,Muted),6);
        var rows=new StackPanel();
        Add(topics,Pair(Txt(l("表示名","显示名称"),12,Muted,true),Txt(l("英語の検索語または検索式","英文关键词或检索式"),12,Muted,true),186),12);
        Add(topics,rows,2);
        var names=new List<TextBox>();var queries=new List<TextBox>();
        Action<ResearchTopic> addTopic=t=>{
            var name=Field(t.name,45);var query=Field(t.query,450);query.ToolTip=l("例  solid electrolyte ionic conductivity","例如  solid electrolyte ionic conductivity");
            names.Add(name);queries.Add(query);
            var del=Btn("×",()=>{});del.Padding=new Thickness(8,1,8,1);del.Width=32;del.ToolTip=l("このテーマを削除","删除本行");
            var pair=Pair(name,Gap(Pair(query,Gap(del,7),0),8),178);Add(rows,pair,6);
            del.Click+=delegate{
                if(names.Count==1){name.Clear();query.Clear();return;}
                rows.Children.Remove(pair);names.Remove(name);queries.Remove(query);more.IsEnabled=names.Count<6;
            };
            more.IsEnabled=names.Count<6;
        };
        foreach(var t in x.topics)addTopic(t);
        more.Click+=delegate{if(names.Count<6){addTopic(new ResearchTopic());names.Last().Focus();}};
        clear.Click+=delegate{rows.Children.Clear();names.Clear();queries.Clear();addTopic(new ResearchTopic());names[0].Focus();};
        var restore=Btn(l("初期の 3 テーマに戻す","恢复默认三个方向"),()=>{rows.Children.Clear();names.Clear();queries.Clear();foreach(var t in Defaults(x.language))addTopic(t);});
        restore.HorizontalAlignment=HorizontalAlignment.Left;restore.Padding=new Thickness(9,3,9,3);Add(topics,restore,11);
        Add(right,Card(topics));
        var modelPane=new StackPanel();var bar=Split(0);Place(bar,Txt(l("AI とモデル","AI 引擎与模型"),18,Ink,true),0,0);
        var combo=Pick(new[]{l("自動選択","自动选择"),"Codex CLI","Antigravity CLI","Claude Code CLI"},Array.IndexOf(keys,x.engine),169);
        Place(bar,combo,1,0);Add(modelPane,bar);
        Add(modelPane,Txt(l("モデル名を直接入力するか、候補を取得して選択します。空欄の場合は CLI の既定モデルを使用します。","可以直接输入模型名，也可以读取候选后选择。留空即使用对应 CLI 的默认模型。"),13,Muted),6);
        var boxes=new Dictionary<string,ComboBox>();
        for(int j=1;j<4;j++){
            var key=keys[j];var c=new ComboBox();FormatCombo(c,Double.NaN);c.IsEditable=true;c.IsTextSearchEnabled=false;
            if(catalogs.ContainsKey(key))c.ItemsSource=catalogs[key];
            c.Text=x.models.ContainsKey(key)?x.models[key]:"";boxes[key]=c;
            var reset=Btn(l("既定","默认"),()=>{c.SelectedIndex=-1;c.Text="";});reset.Padding=new Thickness(10,2,10,2);
            Add(modelPane,Pair(Txt(engineNames[j],13,Ink,true),Pair(c,Gap(reset,8),0),142),8);
        }
        var hint=Txt("",12,Muted);
        Action switchEngine=()=>{
            foreach(var p in boxes)p.Value.IsEnabled=combo.SelectedIndex==0||keys[combo.SelectedIndex]==p.Key;
            hint.Text=combo.SelectedIndex==0?l("自動選択では Codex、Antigravity、Claude Code の順に試します。","自动选择会依次尝试 Codex、Antigravity、Claude Code。"):l("選択した CLI のみ使用します。","仅调用你选择的 CLI。");
        };
        combo.SelectionChanged+=delegate{switchEngine();};switchEngine();
        var obtain=Btn(l("モデル候補を取得","读取模型列表"),()=>{});
        obtain.Click+=delegate{FetchModels(obtain,boxes,hint,x.language);};
        Add(modelPane,Pair(obtain,Gap(hint,12),156),12);
        Add(right,Card(modelPane),13);
        var cols=Pair(left,Gap(right,15),375);cols.Margin=new Thickness(24,16,24,16);cols.VerticalAlignment=VerticalAlignment.Top;
        Place(host,new ScrollViewer{Content=cols,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled},0,1);
        var bottom=Split(0);bottom.Margin=new Thickness(24,0,24,0);
        var msg=Txt(Personal?l("設定と論文はアプリの data フォルダーに保存されます。","设置和论文保存在本应用的 data 文件夹内。"):l("設定と論文はこの PC のユーザーごとに保存されます。","设置和论文保存在当前 Windows 用户的本地目录。"),12,Muted);Place(bottom,msg,0,0);
        Action capture=()=>{
            x.language=languages.SelectedIndex==0?"ja":"zh";x.engine=keys[combo.SelectedIndex];
            x.months=span.SelectedIndex<spans.Length?spans[span.SelectedIndex]:12;
            x.fromDate=span.SelectedIndex==spans.Length?start.Text.Trim():"";x.toDate=span.SelectedIndex==spans.Length?end.Text.Trim():"";
            x.timer=auto.IsChecked==true;x.time=clock.Text.Trim();x.count=limit.SelectedIndex+2;
            x.includeReviews=rev.IsChecked==true;x.includePreprints=pre.IsChecked==true;
            x.databases=dbNames.Where((n,k)=>checks[k].IsChecked==true).ToArray();
            foreach(var p in boxes)x.models[p.Key]=p.Value.Text.Trim();
            var defs=Defaults(x.language);
            x.topics=names.Select((v,i)=>{
               var match=defs.FirstOrDefault(t=>t.query==queries[i].Text.Trim());
               var label=v.Text.Trim();
               if(match!=null&&match.id=="ro"&&(label=="RO 膜模拟"||label=="逆浸透膜シミュレーション"))label=match.name;
               return new ResearchTopic{id=match==null?"t"+(i+1):match.id,name=label,query=queries[i].Text.Trim()};
            }).ToArray();
        };
        languages.SelectionChanged+=delegate{capture();Form(x);};
        Action<bool> commit=go=>{
            capture();
            try{
                DateTime a,b;
                if(span.SelectedIndex==spans.Length&&(!DateTime.TryParseExact(x.fromDate,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out a)||a>DateTime.Today||
                    (x.toDate!=""&&(!DateTime.TryParseExact(x.toDate,"yyyy-MM-dd",CultureInfo.InvariantCulture,DateTimeStyles.None,out b)||b<a||b>DateTime.Today))))
                    throw new Exception(l("開始日と終了日を YYYY-MM-DD 形式で確認してください。","请核对起止日期，格式为 YYYY-MM-DD，不能晚于今天。"));
                if(x.databases.Length==0)throw new Exception(l("データベースを 1 つ以上選んでください。","请至少选择一个数据库。"));
                if(x.topics.Any(t=>t.name==""||t.query=="")||x.topics.Select(t=>t.query.ToLowerInvariant()).Distinct().Count()!=x.topics.Length)
                    throw new Exception(l("テーマ名と検索語を入力し、重複する検索式を削除してください。","请填写每行的主题名称和检索词，删除重复的检索式。"));
                if(x.timer&&!Regex.IsMatch(x.time,@"^(?:[01]\d|2[0-3]):[0-5]\d$"))throw new Exception(l("時刻を HH:mm 形式で入力してください。","请用 HH:mm 格式填写时间。"));
                if(x.models.Values.Any(v=>v.Length>200||(v!=""&&(!Regex.IsMatch(v,@"^[\p{L}\p{N}][\p{L}\p{N} ._:@+/()\[\]-]*$")||v.Contains(" -")))))throw new Exception(l("モデル名または ID を確認してください。","请检查模型名称或 ID，不能含命令字符。"));
                if(Hash(x)!=Hash(cfg))x.profile=Hash(x);
                SaveConfig(x);cfg=x;BuildView();if(go)Generate();
            }catch(Exception e){msg.Foreground=B("#B23C28");msg.Text=e.Message;}
        };
        var buttons=Row();
        buttons.Children.Add(Btn(l("戻る","返回"),BuildView));
        buttons.Children.Add(Gap(Btn(l("保存","保存"),()=>commit(false)),9));
        buttons.Children.Add(Gap(Btn(l("保存して検索","保存并检索"),()=>commit(true),true),9));
        Place(bottom,buttons,1,0);Place(host,Box(bottom,"#FFFFFF",0,0),0,2);
        Content=host;
    }
    static ProcessStartInfo Node(string args){
        var start=new ProcessStartInfo("node.exe",args){WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
        string node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
        if(File.Exists(node))start.FileName=node;
        start.EnvironmentVariables["LABPAPERS_DATA_DIR"]=Data;
        return start;
    }
    async void FetchModels(Button b,Dictionary<string,ComboBox> fields,TextBlock note,string lang){
        b.IsEnabled=false;note.Text=L(lang,"モデルの候補を取得しています…","正在读取模型列表…");
        try{
            string raw=await System.Threading.Tasks.Task.Run(()=>{
                using(var p=Process.Start(Node("models.mjs"))){
                    var t=p.StandardOutput.ReadToEndAsync();var errors=p.StandardError.ReadToEndAsync();
                    if(!p.WaitForExit(40000)){p.Kill();return "";}return t.Result;
                }
            });
            var result=json.Deserialize<Dictionary<string,string[]>>(raw);
            int n=0;
            foreach(var field in fields){
                string val=field.Value.Text;string[] a;
                if(result!=null&&result.TryGetValue(field.Key,out a)&&a!=null){
                    n+=a.Length;catalogs[field.Key]=a;field.Value.ItemsSource=a;
                    field.Value.Text=val;
                }
            }
            note.Text=n==0?L(lang,"取得できません。ログイン状態を確認するか、直接入力してください。","未读取到模型，请检查登录或直接输入。"):L(lang,n+" 件の候補。利用可否はアカウントによって異なります。","共 "+n+" 个候选，实际权限以账号为准。");
        }catch{note.Text=L(lang,"Node.js と CLI の設定を確認してください。","请检查 Node.js 和 CLI 安装。");}
        finally{b.IsEnabled=true;}
    }
}
