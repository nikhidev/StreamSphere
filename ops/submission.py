from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

root = Path(__file__).resolve().parents[1]
evidence = root / "output/evidence"
target = root / "output/pdf/StreamSphere-submission.pdf"
target.parent.mkdir(parents=True, exist_ok=True)
ink = colors.HexColor("#212637")
accent = colors.HexColor("#343f52")
soft = colors.HexColor("#eaf1de")
styles = {}
for label, font, size, leading, color in [
    ("kicker","Helvetica-Bold",10,14,accent),
    ("title","Helvetica-Bold",34,38,ink),
    ("head","Helvetica-Bold",22,26,ink),
    ("body","Helvetica",10.5,15,ink),
    ("small","Helvetica",9,12,ink),
    ("white","Helvetica-Bold",9,12,colors.white),
]:
    styles[label] = ParagraphStyle(label,fontName=font,fontSize=size,leading=leading,textColor=color,spaceAfter=8)
story = []

def p(text, style="body"):
    story.append(Paragraph(text, styles[style]))

def page(kicker, title):
    story.append(PageBreak())
    p(kicker,"kicker")
    p(title,"head")

def table(headers, values, widths):
    rows = [[Paragraph(text, styles["white"]) for text in headers]]
    rows += [[Paragraph(text, styles["small"]) for text in row] for row in values]
    item = Table(rows,colWidths=widths,repeatRows=1)
    item.setStyle(TableStyle([
        ("BACKGROUND",(0,0),(-1,0),accent),("ROWBACKGROUNDS",(0,1),(-1,-1),[soft,colors.white]),
        ("VALIGN",(0,0),(-1,-1),"TOP"),("LEFTPADDING",(0,0),(-1,-1),8),("RIGHTPADDING",(0,0),(-1,-1),8),
        ("TOPPADDING",(0,0),(-1,-1),4),("BOTTOMPADDING",(0,0),(-1,-1),3),
    ]))
    story.extend([item,Spacer(1,11)])

def picture(name,title):
    file = evidence / name
    if file.exists():
        width,height = ImageReader(str(file)).getSize()
        factor = min(485/width,275/height)
        story.append(Image(str(file),width=width*factor,height=height*factor))
        p(title,"small")

p("LOCAL ASSESSMENT PACKAGE","kicker")
p("StreamSphere","title")
p("Streaming catalog and playback entitlements","head")
p("A streaming workspace for a synthetic catalog, protected playback, watch progress, playlists, sandbox subscriptions and media publishing.")
table(["Deliverable","Location"],[
    ("Project",r"D:\StreamSphere"),
    ("Local application","http://127.0.0.1:4468/"),
    ("REST API","http://127.0.0.1:4468/api/v1"),
    ("Test and screenshot evidence","output/evidence"),
    ("Browser recording","output/video/StreamSphere-preview.webm"),
],[162,323])
p("Review the viewer and studio flows.","kicker")
p("Use the local Viewer account to save and play Into the Blue, then check My library for progress. Cancel sandbox Plus and try the same title. The API denies a new grant and rejects requests replaying an older grant.")
p("As Content editor, create a draft and upload one of the bundled test clips. Wait for the FFmpeg rendition and thumbnail to finish. Publish the ready asset and confirm it appears in the catalog. Media operations handles failed jobs and Subscription support can inspect viewer states.")
p("Local accounts and media are synthetic. Subscriptions do not charge money. Public hosting and GitHub publication are pending.","small")

page("APPLICATION","Catalog and protected player")
picture("catalog.png","The public catalog exposes metadata and posters. Video bytes require an authorized player.")
picture("playback.png","The browser plays a Plus title through a signed same-origin media endpoint.")

page("ENGINEERING","Protected delivery and verification")
p("A playback request locks the account to enforce two active devices. Stream requests validate their signature and expiry, account, session, rendition and current entitlement. An expired subscription prevents a new HTTP range request from returning video.")
p("The upload API validates the byte format and size and deduplicates the upload under the title lock. The worker leases one persistent job and FFmpeg creates a 540p rendition and JPEG thumbnail. Only the worker holding the current lease can commit the rendition.")
checks = []
for name,label in [
    ("build.txt","Next.js production build and TypeScript"),("api-coverage.txt","Node API coverage report"),("api-tests.txt","API integration on embedded PostgreSQL"),
    ("postgres-tests.txt","API integration on native PostgreSQL"),("python-tests.txt","FastAPI ranking and media key validation"),
    ("pipeline.txt","FFmpeg upload, rendition, thumbnail and playback"),
    ("browser-test.txt","Browser playback, watch history and cancellation"),("restore.txt","Local PostgreSQL backup restore"),
    ("compose-config.txt","Docker Compose parse"),("npm-audit.txt","npm runtime dependency audit"),
]:
    checks.append((label,name if (evidence/name).exists() else "Pending"))
table(["Verification","Evidence file"],checks,[286,199])
p("The README links to architecture, database and data-flow diagrams, the OpenAPI specification, the Postman collection and the incident procedures.","small")

page("ASSESSMENT MATRIX","Local coverage and pending work")
table(["#","Assessment","Status"],[
    ("01","Streaming frontend","Catalog, filters, details, player, library, sign-in and content studio."),
    ("02","Streaming APIs","Catalog, upload, processing, playback, subscriptions, playlist and history."),
    ("03","Media database","Assets, renditions, jobs, subscriptions, devices, grants and progress."),
    ("04","Security","Password accounts, device limits, signed playback and role checks."),
    ("05","Media processing","FFmpeg input validation, metadata, H.264 rendition and JPEG thumbnail."),
    ("06","Recommendations","Genre ranking, cold start and aggregate observed watch time."),
    ("07","Playback engine","Entitlement recheck, grant expiry, device limits and progress."),
    ("08","Integrations","Local storage, signed delivery, FFmpeg and sandbox billing. External providers pending."),
    ("09","Containers","Docker files and Compose health checks. PostgreSQL queue used in place of Redis. Runtime verification pending."),
    ("10","Git collaboration","Local commits and review policy. Hosted change controls pending."),
    ("11","CI/CD","Verification workflow supplied. Hosted runs, staging and release evidence pending."),
    ("12","Testing","Expired subscription, replay, concurrent devices, upload validation, processing and progress."),
    ("13","API documentation","OpenAPI and Postman for implemented routes."),
    ("14","Deployment","Proxy config and backup guidance. Production HTTPS, CDN and monitoring pending."),
    ("15","Incident simulation","Local replay and job cases plus runbook. Live incident drills pending."),
],[32,145,308])

def footer(canvas,doc):
    width,height=doc.pagesize
    canvas.setFillColor(accent)
    canvas.rect(0,height-10,width,10,fill=1,stroke=0)
    canvas.setStrokeColor(soft)
    canvas.line(55,45,width-55,45)
    canvas.setFillColor(accent)
    canvas.setFont("Helvetica",9)
    canvas.drawString(55,30,"StreamSphere / Local review")
    canvas.drawRightString(width-55,30,str(doc.page))

doc = SimpleDocTemplate(str(target),pagesize=(595,842),leftMargin=55,rightMargin=55,topMargin=48,bottomMargin=58,title="StreamSphere Submission")
doc.build(story,onFirstPage=footer,onLaterPages=footer)
print(target)
