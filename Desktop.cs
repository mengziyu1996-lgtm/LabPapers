using System;
using System.Linq;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Media;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media.Imaging;
using System.Windows.Input;
using System.Windows.Threading;
using System.Web.Script.Serialization;
using System.Diagnostics;
using System.Threading;
using System.Collections.Generic;
using Forms=System.Windows.Forms;

class BodyPassage {
    public string id,section,label,original,translation;
    public int page;
}
class Paper {
    public string title,titleZh,abstractText,topicName,topic,venue,doi,url,date,type,why,innovation,translation,pdf,pdfSource,pdfWarning,copyNote,headingSource;
    public string @abstract { get; set; }
    public string abstractEn;
    public string bodyState,bodyNotice;
    public BodyPassage[] bodyTranslations;
    public string[] headings,outline,authors;
    public int pages;
    public string Area { get {return !String.IsNullOrWhiteSpace(topicName)?topicName:topic=="ro"?"RO 膜模拟":topic=="ai"?"AI for Materials":"Agent for Materials";} }
    public string Color { get {return topic=="ro"?"#007365":topic=="ai"?"#4951A0":"#A04D1E";} }
    public string Tint { get {return topic=="ro"?"#DCF5ED":topic=="ai"?"#EBEDFF":"#FFF0DE";} }
}
class Issue {
    public string day,from,to,createdAt,language;
    public Dictionary<string,string> models;
    public string[] engines,warnings;
    public Paper[] items;
    public int count;
}

partial class Reader:Window {
    static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
    const string Ink="#142F33", Muted="#50676D", Green="#006B5A", Bg="#F1F5F4", Line="#D7E3E0";
    static readonly string[] keys={"auto","codex","agy","claude"};
    static readonly string[] engineNames={"自动选择","Codex CLI","Antigravity CLI","Claude Code CLI"};
    static FontFamily Ui=new FontFamily("Segoe UI, Yu Gothic UI, Microsoft YaHei UI");
    ComboBox dates;
    StackPanel cards=new StackPanel(), detail=new StackPanel();
    ScrollViewer paperScroll;
    TextBlock bodyHeading;
    TextBlock state,range,small;
    Button run;
    Issue issue;
    int active;
    bool busy,updating,preview;
    string date="",lastError="";
    Forms.NotifyIcon notify;
    Process worker;
    internal static EventWaitHandle wake;
    static Brush B(string c){return (Brush)new BrushConverter().ConvertFromString(c);}
    static TextBlock Txt(string s,double size,string color,bool strong=false){
        return new TextBlock{Text=s??"",TextWrapping=TextWrapping.Wrap,FontSize=size,Foreground=B(color),FontFamily=Ui,
            FontWeight=strong?FontWeights.SemiBold:FontWeights.Normal,LineHeight=Math.Ceiling(size*1.55),VerticalAlignment=VerticalAlignment.Center};
    }
    static void Add(Panel p,FrameworkElement x,double top=0){x.Margin=new Thickness(0,top,0,0);p.Children.Add(x);}
    static StackPanel Row(){return new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};}
    static void Place(Grid g,UIElement item,int x,int y){ Grid.SetColumn(item,x);Grid.SetRow(item,y);g.Children.Add(item);}
    static Grid Split(double left){
        Grid g=new Grid();g.ColumnDefinitions.Add(new ColumnDefinition{Width=left>0?new GridLength(left):new GridLength(1,GridUnitType.Star)});
        g.ColumnDefinitions.Add(new ColumnDefinition{Width=left>0?new GridLength(1,GridUnitType.Star):GridLength.Auto});return g;
    }
    static Border Box(UIElement child,string color,int radius,int pad){
        return new Border{Background=B(color),CornerRadius=new CornerRadius(radius),Padding=new Thickness(pad),Child=child};
    }
    static new Border Tag(string label,string color,string tint){
        var b=Box(Txt(label,12,color,true),tint,5,0);b.Padding=new Thickness(9,2,9,2);b.HorizontalAlignment=HorizontalAlignment.Left;return b;
    }
    static Button Btn(string caption,Action handler,bool filled=false){
        var b=new Button{Content=caption,FontFamily=Ui,FontSize=13,FontWeight=FontWeights.SemiBold,Cursor=Cursors.Hand,
            Padding=new Thickness(15,7,15,7),Foreground=B(filled?"#FFFFFF":Ink),Background=B(filled?Green:"#FFFFFF"),
            BorderBrush=B(filled?Green:"#BFCFCD"),BorderThickness=new Thickness(1),MinHeight=35};
        var f=new FrameworkElementFactory(typeof(Border));
        f.SetValue(Border.CornerRadiusProperty,new CornerRadius(7));
        f.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(Button.BackgroundProperty));
        f.SetValue(Border.BorderBrushProperty,new TemplateBindingExtension(Button.BorderBrushProperty));
        f.SetValue(Border.BorderThicknessProperty,new TemplateBindingExtension(Button.BorderThicknessProperty));
        f.SetValue(Border.PaddingProperty,new TemplateBindingExtension(Button.PaddingProperty));
        var c=new FrameworkElementFactory(typeof(ContentPresenter));c.SetValue(FrameworkElement.VerticalAlignmentProperty,VerticalAlignment.Center);
        c.SetValue(FrameworkElement.HorizontalAlignmentProperty,HorizontalAlignment.Center);f.AppendChild(c);
        b.Template=new ControlTemplate(typeof(Button)){VisualTree=f};
        b.MouseEnter+=delegate{b.Opacity=.80;};b.MouseLeave+=delegate{b.Opacity=1;};
        b.Click+=delegate{handler();};return b;
    }
    void Open(string file){
        try{Process.Start(new ProcessStartInfo(file){UseShellExecute=true});}catch(Exception ex){MessageBox.Show(ex.Message,T("開けませんでした","无法打开"));}
    }
    void OpenWeb(string url){
        Uri u;if(Uri.TryCreate(url,UriKind.Absolute,out u)&&u.Scheme=="https")Open(u.AbsoluteUri);
    }
    static string Current(){return DateTime.Now.ToString("yyyy-MM-dd");}
    string Folder(){return Path.Combine(Data,date);}
    void FormatCombo(ComboBox b,double width){
        b.Width=width;b.Height=35;b.FontSize=13;b.FontFamily=Ui;b.VerticalContentAlignment=VerticalAlignment.Center;
        b.Padding=new Thickness(10,2,5,2);b.BorderBrush=B("#BCCBC9");b.Background=B("#FFFFFF");b.Foreground=B(Ink);
    }
    public Reader(bool auto,bool render) {
        preview=render;
        Directory.CreateDirectory(Data);
        cfg=LoadConfig();
        UseLayoutRounding=true;Background=B(Bg);
        TextOptions.SetTextFormattingMode(this,TextFormattingMode.Display);
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        Width=render?1190:Math.Min(1200,SystemParameters.WorkArea.Width-16);
        Height=render?850:Math.Min(854,SystemParameters.WorkArea.Height-16);
        MinWidth=Math.Min(955,Width);MinHeight=Math.Min(590,Height);
        BuildView();
        if(!Personal&&!File.Exists(ConfigFile)&&!auto)Configure();
        if(!render){
            notify=new Forms.NotifyIcon{Icon=System.Drawing.Icon.ExtractAssociatedIcon(System.Reflection.Assembly.GetExecutingAssembly().Location),Text=Personal?"材料研究日报":"Lab Papers",Visible=true};
            notify.BalloonTipClicked+=delegate{WindowState=WindowState.Normal;Activate();};
            notify.DoubleClick+=delegate{WindowState=WindowState.Normal;Activate();};
            Closed+=delegate{notify.Visible=false;notify.Dispose();};
            var timer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};
            timer.Tick+=delegate{
                if(wake!=null&&wake.WaitOne(0)){WindowState=WindowState.Normal;Activate();}
                if(!editing&&!busy&&delivered!=null&&delivered.WaitOne(0))PresentScheduled();
                if(!editing&&!busy&&requested!=null&&requested.WaitOne(0))Generate();
                if(!Personal&&!busy&&!editing&&cfg.timer&&autoDay!=Current()&&DateTime.Today.DayOfWeek!=DayOfWeek.Saturday&&DateTime.Today.DayOfWeek!=DayOfWeek.Sunday&&DateTime.Now.ToString("HH:mm")==cfg.time){
                    autoDay=Current();Generate();
                }
            };
            timer.Start();
            if(auto)ContentRendered+=delegate{if(!busy&&!editing)Generate();};
        }
    }
    void BuildView(){
        editing=false;issue=null;date="";active=0;dates=new ComboBox();cards=new StackPanel();detail=new StackPanel();
        Ui=new FontFamily(T("Segoe UI, Yu Gothic UI, Meiryo, Microsoft YaHei UI","Segoe UI, Microsoft YaHei UI, Yu Gothic UI"));
        FontFamily=Ui;
        Title=Personal?T("論文ダイジェスト","材料研究日报")+"  ·  Materials Daily":T("論文ダイジェスト","研究室文献日报")+"  ·  Lab Papers";
        var layout=new Grid{Background=B(Bg)};
        foreach(var h in new[]{84,70,-1,44}) layout.RowDefinitions.Add(new RowDefinition{Height=h<0?new GridLength(1,GridUnitType.Star):new GridLength(h)});
        Content=layout;
        var head=Split(0);
        var brand=Row();
        var symbol=new System.Windows.Shapes.Path{Data=Geometry.Parse("M2,9 L21,1 40,9 21,17 Z M2,16 L21,24 40,16 M2,23 L21,31 40,23"),Stroke=B("#62DCC4"),StrokeThickness=2.5,StrokeLineJoin=PenLineJoin.Round,VerticalAlignment=VerticalAlignment.Center};
        brand.Children.Add(symbol);
        var title=new StackPanel{VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(16,0,0,0)};
        Add(title,Txt(T("論文ダイジェスト",Personal?"材料研究日报":"研究室文献日报"),22,"#FFFFFF",true));
        Add(title,Txt(Personal?"M A T E R I A L S    D A I L Y":"L A B    P A P E R S",10,"#9CCDC4",true));
        brand.Children.Add(title);Place(head,brand,0,0);
        var controls=Row();
        var engineLabel=cfg.engine=="auto"?T("自動選択","自动选择"):cfg.engine;
        string selected;
        if(cfg.models.TryGetValue(cfg.engine,out selected)&&!String.IsNullOrWhiteSpace(selected))engineLabel+="  /  "+selected;
        var engineText=Txt(engineLabel,13,"#C2EAE2",true);engineText.MaxWidth=216;engineText.TextWrapping=TextWrapping.NoWrap;engineText.TextTrimming=TextTrimming.CharacterEllipsis;engineText.ToolTip=engineLabel;
        controls.Children.Add(engineText);
        edit=Btn(T("テーマ・モデル設定","主题与模型设置"),Configure);controls.Children.Add(Gap(edit,14));
        run=Btn(T("今日の論文を検索","获取今日推荐"),Generate);run.Background=B("#8BE3CD");run.BorderBrush=run.Background;controls.Children.Add(Gap(run,10));
        Place(head,controls,1,0);
        var banner=Box(head,"#113D3E",0,0);banner.Padding=new Thickness(26,0,26,0);Place(layout,banner,0,0);
        var tools=Split(0);tools.Margin=new Thickness(26,0,26,0);
        var left=Row();left.Children.Add(Txt(T("ライブラリ","阅读清单"),18,Ink,true));
        FormatCombo(dates,194);dates.Margin=new Thickness(16,0,16,0);left.Children.Add(dates);
        dates.SelectionChanged+=delegate{if(!updating&&dates.SelectedItem!=null)LoadDay((string)((ComboBoxItem)dates.SelectedItem).Tag);};
        range=Txt("",12,Muted);left.Children.Add(range);
        Place(tools,left,0,0);
        var util=Row();
        var show=Btn(T("レポートを開く","打开日报"),delegate{var f=Path.Combine(Folder(),issue!=null&&issue.language=="ja"?"レポート.md":"日报.md");if(File.Exists(f))Process.Start("notepad.exe","\""+f+"\"");else Open(Data);});
        show.Margin=new Thickness(0,0,9,0);util.Children.Add(show);
        util.Children.Add(Btn(T("保存フォルダー","文献文件夹"),delegate{Open(Directory.Exists(Folder())?Folder():Data);}));
        Place(tools,util,1,0);Place(layout,tools,0,1);
        var body=Split(328);body.Margin=new Thickness(24,0,24,0);
        var sidebar=new ScrollViewer{Content=cards,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Margin=new Thickness(0,0,13,0)};
        Place(body,sidebar,0,0);
        paperScroll=new ScrollViewer{Content=detail,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
        detail.Margin=new Thickness(25,20,24,27);
        var page=Box(paperScroll,"#FFFFFF",13,0);page.BorderBrush=B(Line);page.BorderThickness=new Thickness(1);
        Place(body,page,1,0);Place(layout,body,0,2);
        var status=Split(0);status.Margin=new Thickness(25,0,25,0);
        state=Txt("",12,Muted);state.TextWrapping=TextWrapping.NoWrap;state.TextTrimming=TextTrimming.CharacterEllipsis;
        small=Txt(Personal?T("Windows  ·  任意設定","Windows  ·  可选定时启动"):cfg.timer?T("起動中の平日  ·  ","工作日运行中  ·  ")+cfg.time:T("アプリ内の予約なし","应用内未设定时"),12,Muted);
        Place(status,state,0,0);Place(status,small,1,0);Place(layout,status,0,3);
        Reload();
    }
    // Adding a translation to an older issue must not change its reading-list date.
    static DateTime IssueTime(string file){
        try{
            using(var reader=File.OpenText(file)){
                var header=new char[512];
                var text=new string(header,0,reader.Read(header,0,header.Length));
                var stamp=System.Text.RegularExpressions.Regex.Match(text,@"""createdAt""\s*:\s*""([^""]+)""");
                DateTimeOffset time;
                if(stamp.Success&&DateTimeOffset.TryParse(stamp.Groups[1].Value,out time))return time.LocalDateTime;
            }
        }catch(IOException){}
        catch(UnauthorizedAccessException){}
        return File.GetLastWriteTime(file);
    }
    void Reload(){
        updating=true;dates.Items.Clear();int todayIndex=-1;
        var archives=Directory.GetDirectories(Data).Select(d=>Path.GetFileName(d))
            .Where(n=>System.Text.RegularExpressions.Regex.IsMatch(n,@"^\d{4}-\d\d-\d\d(?:_[a-f0-9]{12})?$")&&File.Exists(Path.Combine(Data,n,"issue.json")))
            .Select(n=>new {Name=n,Time=IssueTime(Path.Combine(Data,n,"issue.json"))}).OrderByDescending(x=>x.Time);
        foreach(var archive in archives){
            string n=archive.Name;
            if(n==CurrentFolder())todayIndex=dates.Items.Count;
            dates.Items.Add(new ComboBoxItem{Tag=n,Content=n.Substring(0,10)+"   "+archive.Time.ToString("HH:mm:ss")});
        }
        if(dates.Items.Count>0)dates.SelectedIndex=Math.Max(0,todayIndex);
        updating=false;
        if(dates.SelectedItem!=null){
            LoadDay((string)((ComboBoxItem)dates.SelectedItem).Tag);
            if(todayIndex<0&&date.StartsWith(Current()))state.Text=T("以前の設定で作成したレポートです。右上から新しい条件で検索できます。","当前显示旧设置下的日报。点击右上角可按新设置生成。");
        }
        else {cards.Children.Clear();detail.Children.Clear();
            Add(detail,Txt(T("最初の論文を探しましょう","开始检索你的第一期论文"),23,Ink,true));
            Add(detail,Txt(T("右上の「今日の論文を検索」で、設定したテーマの論文を検索します。抄録を翻訳し、公開 PDF がある場合は保存します。","点击右上角的“获取今日推荐”检索所选主题，翻译摘要并尝试保存开放 PDF。"),15,Muted),15);
            foreach(var t in cfg.topics){var panel=new StackPanel();Add(panel,Txt(t.name,15,Green,true));Add(panel,Txt(t.query,13,Muted),5);Add(cards,Card(panel),9);}
            Add(detail,Txt(T("初回は Node.js 24 と、ログイン済みの Codex、Antigravity、Claude Code のいずれかが必要です。","请先安装 Node.js 24，并登录 Codex、Antigravity 或 Claude Code 中的一款。"),14,Muted),18);
            state.Text=T("保存先  ","保存到  ")+Data;}
    }
    void LoadDay(string day) {
        date=day;
        try{
            issue=new JavaScriptSerializer{MaxJsonLength=8388608}.Deserialize<Issue>(File.ReadAllText(Path.Combine(Folder(),"issue.json")));
            range.Text=issue.items.Length+T(" 本    /    PDF "," 篇选读   /   PDF ")+issue.items.Count(p=>!String.IsNullOrEmpty(p.pdf)&&File.Exists(Path.Combine(Folder(),p.pdf)))+T(" 件"," 份");
            state.Text=T("対象期間  ","检索范围  ")+issue.from+" — "+(issue.to??issue.day)+"    ·    "+issue.count+T(" 件の候補    ·    "," 条候选    ·    ")+String.Join(" / ",issue.engines.Select(k=>k+(issue.models!=null&&issue.models.ContainsKey(k)&&!String.IsNullOrEmpty(issue.models[k])?" · "+issue.models[k]:"")));state.ToolTip=state.Text;
            if(issue.warnings!=null&&issue.warnings.Length>0){state.Text+="    ·    "+issue.warnings.Length+T(" 件の注意事項"," 条提示，悬停查看");state.ToolTip=String.Join("\n",issue.warnings);}else state.ToolTip=null;
            SelectPaper(0);
        }catch(Exception){detail.Children.Clear();cards.Children.Clear();state.Text=T("レポートを読み込めません。issue.json を確認してください。","无法读取这期日报，请检查文件夹内的 issue.json。");}
    }
    void SelectPaper(int index){
        active=index;cards.Children.Clear();detail.Children.Clear();
        for(int i=0;i<issue.items.Length;i++){
            var q=issue.items[i];int slot=i;
            var col=new StackPanel();
            var line=Split(0);Place(line,Tag(q.Area,q.Color,q.Tint),0,0);
            Place(line,Txt((i+1).ToString("00"),15,active==i?Green:"#829794",true),1,0);Add(col,line);
            Add(col,Txt(q.titleZh,16,Ink,true),9);
            var venue=Txt(q.venue,12,Muted);venue.TextWrapping=TextWrapping.NoWrap;venue.TextTrimming=TextTrimming.CharacterEllipsis;Add(col,venue,8);
            var meta=Split(0);Place(meta,Txt(q.date+(q.type=="preprint"?T("  ·  プレプリント","  ·  预印本"):""),12,Muted),0,0);
            bool has=!String.IsNullOrEmpty(q.pdf)&&File.Exists(Path.Combine(Folder(),q.pdf));
            Place(meta,Txt(has?"PDF  ·  "+q.pages+T(" p."," 页"):T("抄録のみ","仅摘要"),12,has?Green:Muted,true),1,0);Add(col,meta,4);
            var tile=Box(col,active==i?"#F7FFFC":"#FFFFFF",11,15);
            tile.BorderBrush=B(active==i?"#008670":Line);tile.BorderThickness=new Thickness(active==i?2:1);tile.Cursor=Cursors.Hand;
            tile.MouseLeftButtonUp+=delegate{SelectPaper(slot);};
            tile.Focusable=true;tile.KeyDown+=(s,e)=>{if(e.Key==Key.Enter||e.Key==Key.Space)SelectPaper(slot);};
            Add(cards,tile,i==0?0:12);
        }
        var p=issue.items[index];
        var bar=Split(0);var tags=Row();tags.Children.Add(Tag(p.Area,p.Color,p.Tint));
        if(p.type=="preprint"){var pre=Tag(T("プレプリント","预印本"),"#8B4B21","#FFF2DF");pre.Margin=new Thickness(7,0,0,0);tags.Children.Add(pre);}
        Place(bar,tags,0,0);
        var actions=Row();actions.Children.Add(Btn(T("掲載ページ  ↗","论文原文  ↗"),delegate{OpenWeb(p.url);}));
        if(!String.IsNullOrEmpty(p.pdf)&&p.pdf==Path.GetFileName(p.pdf)&&p.pdf.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase)&&File.Exists(Path.Combine(Folder(),p.pdf))){
            var read=Btn(T("PDF を開く","打开 PDF")+"  ·  "+p.pages+T(" p."," 页"),delegate{Open(Path.Combine(Folder(),p.pdf));},true);
            read.Margin=new Thickness(8,0,0,0);actions.Children.Add(read);}
        Place(bar,actions,1,0);Add(detail,bar);
        Add(detail,Txt(p.titleZh,23,Ink,true),13);Add(detail,Txt(p.title,15,Muted),4);
        Add(detail,Txt(p.venue+"     ·     "+p.date+(String.IsNullOrEmpty(p.doi)?"":"     ·     "+p.doi),12,Muted),9);
        if(!String.IsNullOrEmpty(p.copyNote))Add(detail,Txt(p.copyNote,12,"#99501F"),6);
        if(!String.IsNullOrEmpty(p.pdfWarning))Add(detail,Txt(p.pdfWarning,12,"#99501F"),5);
        var notes=new StackPanel();
        Add(notes,Txt(T("読む意義","为什么值得读"),14,Green,true));Add(notes,Txt(p.why,14,Ink),4);
        Add(notes,Txt(T("新規性と限界","创新与局限"),14,Green,true),10);Add(notes,Txt(p.innovation,14,Ink),4);
        Add(detail,Box(notes,"#EFF8F4",10,16),17);
        bool translated=!String.IsNullOrWhiteSpace(p.abstractEn);
        string english=translated?p.abstractEn:p.@abstract;
        var translationLabel=issue.language=="ja"?T("抄録の日本語訳","日文摘要"):T("抄録の中国語訳","中文摘要");
        var englishHeading=Txt(translated?"Abstract  ·  "+T("英訳","英文译文"):"Abstract",17,Ink,true);
        var translationHeading=Txt(translationLabel,17,Ink,true);
        bool hasBody=p.bodyTranslations!=null&&p.bodyTranslations.Length>0;
        bodyHeading=Txt(T("本文の重要箇所の翻訳","正文重点翻译"),17,Ink,true);
        var outlineHeading=Txt(T("論文の構成","论文大纲"),17,Ink,true);
        var jump=Row();
        foreach(var h in new[]{englishHeading,translationHeading,bodyHeading,outlineHeading}){
            if(h==englishHeading&&String.IsNullOrWhiteSpace(english))continue;
            if(h==bodyHeading&&!hasBody&&String.IsNullOrEmpty(p.bodyNotice))continue;
            var target=h;
            var link=Btn(h==englishHeading?"Abstract":h.Text,delegate{
                double y=target.TranslatePoint(new Point(0,0),detail).Y;
                paperScroll.ScrollToVerticalOffset(y+4);
            });
            link.Padding=new Thickness(12,4,12,4);link.MinHeight=29;
            link.Foreground=B(Green);link.BorderBrush=B(Line);
            if(h==bodyHeading&&hasBody){
                link.Background=B("#DEF5ED");link.BorderBrush=B("#9FDACE");
                link.ToolTip=p.bodyTranslations.Length+T(" 件の対訳と PDF ページ"," 段重点翻译，可对照原文和 PDF 页码");
            }
            jump.Children.Add(Gap(link,jump.Children.Count>0?7:0));
        }
        Add(detail,jump,16);
        if(!String.IsNullOrWhiteSpace(english)){
            Add(detail,englishHeading,17);
            Add(detail,Txt(english,15,Ink),7);
            if(translated)Add(detail,Expand(T("抄録の原文を表示","对照原摘要"),p.@abstract),10);
        }
        Add(detail,translationHeading,19);
        Add(detail,Txt(p.translation,15,Ink),7);
        if(hasBody){
            Add(detail,bodyHeading,22);
            Add(detail,Txt(p.bodyTranslations.Length+T(" 箇所の抜粋訳です。ページ番号は保存した PDF の先頭から数えます。"," 段正文节译，页码从已下载 PDF 的首页算起。"),12,Muted),3);
            foreach(var part in p.bodyTranslations){
                var stack=new StackPanel();
                var title=Split(0);
                Place(title,Tag(part.label,Green,"#E0F4EE"),0,0);
                Place(title,Txt(T("PDF  ","PDF 第 ")+part.page+T(" ページ"," 页"),12,Muted,true),1,0);
                Add(stack,title);
                Add(stack,Txt(part.translation,15,Ink),9);
                Add(stack,Expand(T("原文と照合","对照正文原文"),part.original),10);
                var panel=Box(stack,"#F8FBFA",9,14);
                panel.BorderBrush=B(Line);panel.BorderThickness=new Thickness(1);
                Add(detail,panel,11);
            }
        }else if(!String.IsNullOrWhiteSpace(p.bodyNotice)){
            Add(detail,bodyHeading,20);
            Add(detail,Txt(p.bodyNotice,14,Muted),7);
        }
        string origin=p.headingSource=="outline"?T("PDF のしおり","PDF 书签"):p.headingSource=="text"?T("PDF 本文の見出し","PDF 正文标题"):T("抄録から推定","仅据摘要推断");
        Add(detail,outlineHeading,20);Add(detail,Txt(T("根拠 · ","依据 · ")+origin,12,Muted),2);
        for(int i=0;i<p.outline.Length;i++)Add(detail,Txt((i+1)+".   "+p.outline[i],14,Ink),7);
        if(p.headings!=null&&p.headings.Length>0)Add(detail,Expand(T("抽出した見出しを確認","核对提取的原始标题"),String.Join("\n",p.headings)),13);
        if(p.authors!=null&&p.authors.Length>0)Add(detail,Txt(T("著者    ","作者    ")+String.Join(", ",p.authors),12,Muted),17);
        if(!String.IsNullOrEmpty(p.pdfSource))Add(detail,Txt("PDF    "+p.pdfSource,12,Muted),6);
        paperScroll.ScrollToTop();
    }
    static Expander Expand(string name,string content){
        var x=Txt(content,14,Muted);x.Margin=new Thickness(4,8,4,4);return new Expander{Header=Txt(name,13,Green,true),Content=x};
    }
    void Alert(string message){
        if(notify!=null)notify.ShowBalloonTip(12000,Personal?"Materials Daily":"Lab Papers",message.Length>220?message.Substring(0,220):message,Forms.ToolTipIcon.Info);
    }
    void ShowProgress(string msg){if(msg!=null)Dispatcher.BeginInvoke(new Action(()=>{state.Text=msg;state.ToolTip=msg;}));}
    void Generate(){
        if(busy)return;
        if(File.Exists(Path.Combine(Data,CurrentFolder(),"issue.json"))){
            Reload();state.Text=T("同じ設定の本日分を開きました。","已打开相同设置下的今日推荐。");return;}
        busy=true;run.IsEnabled=false;run.Content=T("分析中…","分析中 …");edit.IsEnabled=false;
        lastError="";state.Text=T("論文を検索しています…","正在检索论文 …");
        var start=Node("main.mjs run");
        worker=new Process{StartInfo=start,EnableRaisingEvents=true};
        worker.OutputDataReceived+=(s,e)=>ShowProgress(e.Data);
        worker.ErrorDataReceived+=(s,e)=>{if(!String.IsNullOrEmpty(e.Data))lastError+=e.Data+" ";};
        worker.Exited+=delegate{var w=worker;w.WaitForExit();int exit=w.ExitCode;Dispatcher.BeginInvoke(new Action(()=>Finish(exit)));};
        try{worker.Start();worker.BeginOutputReadLine();worker.BeginErrorReadLine();}
        catch(Exception e){lastError=T("Node.js 24 をインストールしてください。","请安装 Node.js 24。")+e.Message;Finish(1);}
    }
    void Finish(int code){
        busy=false;run.IsEnabled=true;run.Content=T("今日の論文を検索","获取今日推荐");edit.IsEnabled=true;
        if(code==0&&File.Exists(Path.Combine(Data,CurrentFolder(),"issue.json"))){
            Reload();if(issue==null)return;Alert(String.Join("\n",issue.items.Select((q,i)=>(i+1)+". "+q.titleZh)));
        }else{
            var msg=String.IsNullOrWhiteSpace(lastError)?T("通信環境と CLI のログイン・利用枠を確認してください。","未生成日报，请检查网络、CLI 登录和可用额度。"):lastError;
            state.Text=msg;state.ToolTip=msg;Alert(msg);File.WriteAllText(Path.Combine(Data,"last-error.txt"),msg);
        }
    }
    public void RenderPreview(string path,int item,bool body=false){
        if(item==-1)Configure();else if(issue!=null&&item<issue.items.Length) SelectPaper(item);
        var target=new RenderTargetBitmap(1190,850,96,96,PixelFormats.Pbgra32);
        var c=(FrameworkElement)Content;c.Measure(new Size(1190,850));c.Arrange(new Rect(0,0,1190,850));c.UpdateLayout();
        if(body&&bodyHeading!=null&&bodyHeading.Parent==detail){
            paperScroll.ScrollToVerticalOffset(bodyHeading.TranslatePoint(new Point(0,0),detail).Y+4);
            c.UpdateLayout();
        }
        target.Render(c);var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(target));using(var stream=File.Create(path))encoder.Save(stream);
    }
    [STAThread] public static int Main(string[] args) {
        try{
            bool render=args.Length>=2&&args[0]=="--preview",auto=args.Contains("--daily");
            if(render){new Reader(false,true).RenderPreview(args[1],args.Length>2?Int32.Parse(args[2]):0,args.Contains("--body"));return 0;}
            if(auto&&(DateTime.Today.DayOfWeek==DayOfWeek.Sunday||DateTime.Today.DayOfWeek==DayOfWeek.Saturday))return 0;
            if(args.Contains("--scheduled"))return RunScheduled();
            bool created,delivery=args.Contains("--show-result");
            string key=WindowKey;
            delivered=new EventWaitHandle(false,EventResetMode.AutoReset,key+"_report");
            requested=new EventWaitHandle(false,EventResetMode.AutoReset,key+"_run");
            wake=new EventWaitHandle(false,EventResetMode.AutoReset,key,out created);
            if(!created){
                if(delivery)delivered.Set();
                else {wake.Set();if(auto)requested.Set();}
                return 0;
            }
            var app=new Application();var reader=new Reader(auto,false);
            if(delivery)delivered.Set();
            app.Run(reader);return 0;
        } catch(Exception e){File.WriteAllText(Path.Combine(Data,"desktop-error.log"),e.ToString());return 1;}
    }
}
