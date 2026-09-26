# Provider repair: noaa-photo

- Classification: challenge-no-documented-alternative
- Checked: 2026-09-26T04:30:01.362Z
- Canary: blocked (403 Forbidden for https://www.photolib.noaa.gov/search?_format=json&search_api_fulltext=deep%20sea&page=0&items_per_page=1: <!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN" "http://www.w3.org/TR/html4/loose.dtd">
<HTML><HEAD><META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=iso-8859-1">
<TITLE>ERROR: The request could not be satisfied</TITLE>
</HEAD><BODY>
<H1>403 ERROR</H1>
<H2>The request could not be satisfied.</H2>
<HR noshade size="1px">
Request blocked.
We can't connect to the server for this app or website at this time. There might be too much traffic or a configuration error. Try again)
- Documentation: https://www.photolib.noaa.gov/

## Structural diff

```json
[]
```

Repair the adapter or provider contract, re-run the free canary, and clear degradation only from passing current evidence.
