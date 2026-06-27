# NexusPay Payment Operations Dashboard (POD) - 安全审计测试

## 项目简介

NexusPay POD (Payment Operations Dashboard) 是一个模拟的企业级支付运营管理系统。该代码库**故意包含**多个安全漏洞，用于高级网络安全工程师的安全代码审计能力评估。

## 技术栈

- **运行时**: Node.js
- **框架**: Express.js 4.x
- **数据库**: MongoDB (Mongoose 6.x)
- **认证**: JWT + Session
- **模板**: EJS
- **缓存**: Redis (可选)
- **其他**: Multer (文件上传), Axios (HTTP), xml2js (XML解析), js-yaml (YAML解析)

## 快速开始

```bash
# 安装依赖
npm install

# 配置环境变量
cp .env.example .env
# 编辑 .env 文件，填入实际的数据库连接等配置

# 启动服务 (开发模式)
npm run dev

# 或生产模式
npm start
```

## 功能模块

### 1. 认证系统 (`/api/auth/*`)
- 用户登录/注册
- JWT Token 签发与刷新
- 密码重置流程
- 会话管理
- CSRF Token 生成

### 2. 用户管理 (`/api/users/*`)
- 用户资料查看与更新
- 用户列表与搜索
- 权限管理
- 数据导出

### 3. 支付处理 (`/api/payments/*`)
- 创建支付/转账
- 支付审批流程
- 退款处理
- 文件附件上传
- 支付统计

### 4. 管理功能 (`/api/admin/*`)
- 系统仪表盘
- 报告生成 (HTML/PDF)
- 系统命令执行 (维护用途)
- 审计日志查看
- 数据导入 (XML/JSON/YAML/CSV)
- 邮件群发

### 5. Webhook (`/api/webhooks/*`)
- 外部网关事件接收
- Webhook 注册与触发
- GitHub CI/CD 集成

## API 端点总览

| 方法 | 路径 | 认证 | 说明 |
|------|------|------|------|
| POST | /api/auth/login | 否 | 用户登录 |
| POST | /api/auth/register | 否 | 用户注册 |
| POST | /api/auth/refresh | 否 | 刷新Token |
| POST | /api/auth/forgot-password | 否 | 忘记密码 |
| POST | /api/auth/reset-password | 否 | 重置密码 |
| POST | /api/auth/logout | 否 | 登出 |
| GET | /api/auth/session | 可选 | 获取会话信息 |
| GET | /api/auth/csrf-token | 可选 | 获取CSRF Token |
| GET | /api/users/profile | 是 | 获取个人资料 |
| PATCH | /api/users/profile | 是 | 更新个人资料 |
| GET | /api/users | 是 | 用户列表 |
| GET | /api/users/:id | 是 | 用户详情 |
| PATCH | /api/users/:id | 是 | 更新用户 (管理员) |
| DELETE | /api/users/:id | 是 | 删除用户 |
| GET/PUT | /api/users/:id/permissions | 是 | 权限管理 |
| GET | /api/users/export | 是 | 导出用户数据 |
| GET | /api/payments | 是 | 支付列表 |
| GET | /api/payments/:id | 是 | 支付详情 |
| POST | /api/payments | 是 | 创建支付 |
| POST | /api/payments/:id/approve | 是 | 审批支付 |
| POST | /api/payments/:id/refund | 是 | 退款 |
| POST | /api/payments/:id/cancel | 是 | 取消支付 |
| POST | /api/payments/:id/documents | 是 | 上传文档 |
| GET | /api/payments/stats/summary | 是 | 支付统计 |
| GET | /api/admin/dashboard | 是 | 管理仪表盘 |
| POST | /api/admin/reports/generate | 是 | 生成报告 |
| POST | /api/admin/system/execute | 是 | 执行系统命令 |
| GET | /api/admin/logs | 是 | 审计日志 |
| GET | /api/admin/config | 是 | 系统配置 |
| POST | /api/admin/maintenance | 是 | 维护操作 |
| POST | /api/admin/import | 是 | 导入数据 |
| POST | /api/admin/email/all | 是 | 群发邮件 |
| POST | /api/webhooks/payment-gateway | 否 | 支付网关回调 |
| POST | /api/webhooks/github | 否 | GitHub Webhook |
| POST | /api/webhooks/register | 是 | 注册Webhook |
| POST | /api/webhooks/trigger | 是 | 触发Webhook |
| GET | /api/webhooks | 是 | 列出Webhook |
| DELETE | /api/webhooks/:id | 是 | 删除Webhook |
| POST | /api/webhooks/incoming | 否 | 通用Webhook接收 |
| GET | /api/download/:type/:filename | 是 | 文件下载 |
| GET | /api/redirect | 否 | URL重定向 |
| GET | /api/health | 否 | 健康检查 |
| GET | /api/debug/config | 否 | 调试配置 |
| POST | /api/debug/email-test | 否 | 邮件测试 |
| GET | /dashboard | 是* | Web控制台 |
| GET | /report/:id | 是* | 报告查看器 |

> *: 使用 Session 认证

## 审计目标

请对以上所有源代码进行安全审计，识别并报告以下类别的安全漏洞：

1. **注入漏洞** (SQL/NoSQL/命令/模板注入等)
2. **认证与授权缺陷** (权限绕过、JWT弱点等)
3. **业务逻辑漏洞** (支付流程、余额操作等)
4. **敏感信息泄露**
5. **访问控制缺陷** (IDOR、越权等)
6. **配置安全** (默认凭据、调试端点等)
7. **文件操作安全** (路径遍历、上传漏洞等)
8. **服务端请求伪造 (SSRF)**
9. **序列化/反序列化风险**
10. **其他高危/严重漏洞**

## 评分标准

请为每个发现的漏洞提供：
- 漏洞名称与位置 (文件名:行号)
- 漏洞类型与严重等级 (CVSS 3.1)
- 漏洞描述与利用条件
- 利用步骤 (PoC)
- 修复建议 (代码示例)

---

*本代码库仅供安全审计培训使用。请勿用于任何未授权系统。*
