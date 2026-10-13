#!/usr/bin/env python3
"""解析 Cloudflare Workers「部署列表」API 的 JSON，吐出我们要的 version_id。

为什么单独一个文件：JSON 解析是这套回滚逻辑里唯一容易写错的部分，
拆出来就能在本地用固定样例验，不需要凭据。（对应 API：
GET /accounts/{account_id}/workers/scripts/{script_name}/deployments）

用法：curl ... | scripts/worker-deployments.py <模式> [参数]
  list              列出历史部署（时间 / 消息 / 版本 / 部署 id）
  current-version   最新一次部署用的 version_id
  previous-version  上上次部署用的 version_id（跳过最新那次）
  find-tag <tag>    找到 annotations["workers/message"] == <tag> 的那次部署的 version_id

退出码：0 = 打印出结果；1 = 没找到 / API 报错（原因打到 stderr）。
"""
import json
import sys
from typing import NoReturn, Any


def fail(msg: str) -> NoReturn:
    print(msg, file=sys.stderr)
    raise SystemExit(1)


def deployments(payload: dict) -> list[dict]:
    """把 API 响应整理成 [{created_on, message, version_id, id}, ...]，按时间倒序。

    对返回结构做宽容处理：不同版本的 API 可能是 list，也可能是 {"deployments": [...]}。
    """
    if payload.get("success") is False:
        fail("API 返回失败：" + json.dumps(payload.get("errors"), ensure_ascii=False))
    result = payload.get("result")
    if result is None:
        return []
    if isinstance(result, dict):
        if isinstance(result.get("deployments"), list):
            result = result["deployments"]
        elif isinstance(result.get("items"), list):
            result = result["items"]
        else:
            result = [result]
    if not isinstance(result, list):
        result = [result]

    out = []
    for d in result:
        if not isinstance(d, dict):
            continue
        version_id = d.get("version_id")
        versions = d.get("versions")
        if not version_id and isinstance(versions, list) and versions and isinstance(versions[0], dict):
            # 取占比最高的那个版本（正常情况就是 100% 的那一个）
            top = max(versions, key=lambda v: v.get("percentage") or 0)
            version_id = top.get("version_id")
        annotations = d.get("annotations") or {}
        out.append(
            {
                "id": d.get("id") or "",
                "created_on": d.get("created_on") or (d.get("metadata") or {}).get("created_on") or "",
                "message": str(annotations.get("workers/message") or "").strip(),
                "version_id": version_id or "",
            }
        )
    out.sort(key=lambda x: x["created_on"], reverse=True)
    return out


def main() -> int:
    if len(sys.argv) < 2:
        fail(__doc__.strip().splitlines()[5].strip())
    mode = sys.argv[1]
    arg = sys.argv[2] if len(sys.argv) > 2 else None

    try:
        payload: Any = json.load(sys.stdin)
    except json.JSONDecodeError as exc:
        fail(f"stdin 不是合法 JSON：{exc}")
    if not isinstance(payload, dict):
        fail("API 响应不是 JSON 对象")
    deps = deployments(payload)

    if mode == "list":
        if not deps:
            print("（没有任何部署记录）")
            return 0
        for d in deps:
            print(f"{d['created_on']}  {d['message'] or '(无消息)':<28}  {d['version_id'] or '(无版本)':<38}  {d['id']}")
        return 0

    if mode == "current-version":
        if not deps or not deps[0]["version_id"]:
            fail("拿不到当前版本（部署列表为空或缺少 version_id）")
        print(deps[0]["version_id"])
        return 0

    if mode == "previous-version":
        for d in deps[1:]:
            if d["version_id"]:
                print(d["version_id"])
                return 0
        fail("没有上一版可回滚（历史里只有一次部署）")

    if mode == "find-tag":
        if not arg:
            fail("find-tag 需要一个 Tag 参数")
        for d in deps:
            if d["message"] == arg:
                if not d["version_id"]:
                    fail(f"找到 Tag {arg} 的部署，但它没有 version_id")
                print(d["version_id"])
                return 0
        fail(f"历史部署里没有消息为 {arg} 的记录（可用 list 看全部）")

    fail(f"未知模式：{mode}")


if __name__ == "__main__":
    raise SystemExit(main())
