import asyncio
import warnings
import os
import sys
if "--check-plugin-imports" in sys.argv:
    import importlib

    requested = sys.argv[sys.argv.index("--check-plugin-imports") + 1:]
    try:
        for module_name in requested:
            importlib.import_module(module_name)
    except Exception as error:
        print(f"Plugin import check failed for {module_name}: {error}", file=sys.stderr)
        raise SystemExit(1) from error
    raise SystemExit(0)

if sys.platform == 'win32':
    warnings.filterwarnings("ignore", message="Proactor event loop does not implement add_reader.*", category=RuntimeWarning)
import socket
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from dotenv import load_dotenv

from config import AppConfig
from logging_config import setup_logging, get_logger
from core.pipeline.manager import PipelineManager
from core.pipeline.log_query import log_query_service
from api.config import router as config_router
from api.live_source import router as live_source_router
from api.logfile import router as logfile_router
from api.dbc import router as dbc_router
from api.export import router as export_router
from core.dbc_manager import DBCManager
from core.backend_context import BackendContext
from features import signal_statistics
from security import ALLOWED_ORIGINS, BackendSecurityMiddleware, backend_token, is_loopback_host
from plugin_loader import BackendPluginLoader

load_dotenv()
config = AppConfig.from_env()

_sys_logger = setup_logging(
    log_dir=config.appLog.log_dir,
    log_level=config.appLog.log_level,
    console_output=config.appLog.log_to_console,
    log_to_file=config.appLog.log_to_file,
    max_file_size_mb=config.appLog.max_log_file_size_mb,
    backup_count=config.appLog.log_backup_count,
    format_style=config.appLog.log_format
)

logger = get_logger(__name__)

if not is_loopback_host(config.fastapi.host) and os.environ.get("WOLFTRACK_ALLOW_REMOTE_BINDING") != "true":
    raise RuntimeError("FASTAPI_HOST must be a loopback address unless WOLFTRACK_ALLOW_REMOTE_BINDING=true")

AUTH_TOKEN = backend_token()

@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.config = config
    
    # Initialize global DBC manager
    user_data_dir = os.environ.get("WOLFTRACK_USER_DATA", os.getcwd())
    app.state.dbc_manager = DBCManager(user_data_dir)
    
    app.state.pipeline_manager = PipelineManager(app.state.config, app.state.dbc_manager)
    
    if app.state.pipeline_manager.has_source():
        await app.state.pipeline_manager.start()

    app.state.plugin_loader = plugin_loader
    await app.state.plugin_loader.load_enabled()
    
    yield
    
    # Stop cleanly
    await app.state.backend_context.cleanup()
    if getattr(app.state, "plugin_loader", None):
        await app.state.plugin_loader.cleanup()
    log_query_service.stop()
    if getattr(app.state, 'pipeline_manager', None):
        await app.state.pipeline_manager.stop()

app = FastAPI(lifespan=lifespan)
plugin_loader = BackendPluginLoader(
    dbc_provider=lambda: app.state.dbc_manager.get_active_dbc()
    if getattr(app.state, "dbc_manager", None) else None,
    log_queries=log_query_service,
)
app.state.auth_token = AUTH_TOKEN
app.add_middleware(BackendSecurityMiddleware, token=AUTH_TOKEN)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

for feature_router in (config_router, live_source_router, logfile_router, dbc_router, export_router):
    app.include_router(feature_router)


@app.post("/api/system/plugins/{plugin_id}/load")
async def load_backend_plugin(plugin_id: str):
    loaded = await app.state.plugin_loader.load_from_state(plugin_id)
    if not loaded:
        from fastapi import HTTPException

        raise HTTPException(status_code=404, detail="Enabled backend plugin not found")
    return {"id": plugin_id, "loaded": True}


@app.post("/api/system/plugins/{plugin_id}/unload")
async def unload_backend_plugin(plugin_id: str):
    unloaded = await app.state.plugin_loader.unload(plugin_id)
    return {"id": plugin_id, "loaded": False, "unloaded": unloaded}


app.mount("/api/plugins", plugin_loader.dispatcher)

backend_context = BackendContext(
    dbc_provider=lambda: (
        app.state.dbc_manager.get_active_dbc()
        if getattr(app.state, "dbc_manager", None)
        else None
    ),
    log_queries=log_query_service,
)
app.state.backend_context = backend_context
signal_statistics.activate(backend_context)
backend_context.mount_routes(app)

if __name__ == "__main__":
    host = config.fastapi.host
    port = config.fastapi.port
    
    if port == 0:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind((host, 0))
        port = sock.getsockname()[1]
        sock.close() 
    
    print(f"WOLFTRACK_WS_PORT={port}", flush=True)
    
    uvicorn.run(app, host=host, port=port, log_level="error")
