import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { TOOL_CATEGORIES, TOOL_REGISTRY, ToolCategory } from '../../services/toolRegistry';
import { ToolId } from '../../types/media';
import { AdsterraDisplayBanner } from '../ads/AdsterraManager';

export const AllToolsPage: React.FC<{ initialCategory?: ToolCategory }> = ({ initialCategory = 'all' }) => {
  const { navigateTo } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory>(initialCategory);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const filteredTools = useMemo(() => {
    let list = TOOL_REGISTRY;

    if (selectedCategory !== 'all') {
      list = list.filter((t) => t.category === selectedCategory || (selectedCategory === 'ai' && t.badge === 'AI'));
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tagline.toLowerCase().includes(q) ||
          t.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }

    return list;
  }, [searchQuery, selectedCategory]);

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-10 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* AUTHENTIC STRIP BACKGROUND ACCENT */}
      <div className="absolute top-0 left-0 right-0 h-[480px] pointer-events-none overflow-hidden z-0 select-none opacity-50">
        <picture>
          <source srcSet="/assets/aistudio/strip_background_2x.webp 2x, /assets/aistudio/strip_background.webp 1x" type="image/webp" />
          <img
            src="/assets/aistudio/strip_background.png"
            alt="Strip background accent"
            className="w-full h-full object-cover object-top"
          />
        </picture>
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#080B16] to-transparent pointer-events-none" />
      </div>

      <div className="max-w-7xl mx-auto space-y-8 relative z-10">
        
        {/* Header */}
        <div className="space-y-3">
          <div className="inline-flex items-center px-3 py-1 rounded-full bg-[#121A2D] border border-slate-800 text-[11px] font-semibold text-cyan-400">
            <span>Comprehensive Directory</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
            All Creative & Media Tools
          </h1>
          <p className="text-sm text-[#A6B2C8] max-w-2xl">
            Browse our full suite of AI video editors, audio processors, format converters, and image utilities.
          </p>
        </div>

        {/* Search & Filter Bar */}
        <div className="bg-[#121A2D] border border-slate-800 p-4 rounded-2xl shadow-xl space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tools by name, task, or format (e.g., MP4, resize, 9:16, compress)..."
                className="w-full bg-[#0E1425] border border-slate-700/80 rounded-xl px-4 py-2 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
              />
            </div>

            {/* View Mode Switcher */}
            <div className="flex items-center bg-[#0E1425] border border-slate-800 rounded-xl p-1 shrink-0 self-end sm:self-auto">
              <button
                onClick={() => setViewMode('grid')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  viewMode === 'grid' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Grid
              </button>
              <button
                onClick={() => setViewMode('list')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                  viewMode === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                List
              </button>
            </div>
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center flex-wrap gap-1.5 pt-1">
            {TOOL_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                  selectedCategory === cat.id
                    ? 'bg-gradient-to-r from-violet-600 to-cyan-600 text-white shadow-md shadow-violet-600/20'
                    : 'bg-[#0E1425] text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {/* RESPONSIVE STANDARD DISPLAY BANNER (BELOW FILTER BAR) */}
        <AdsterraDisplayBanner size="responsive" placement="all-tools-below-filter" />

        {/* Tools Results Display */}
        {filteredTools.length > 0 ? (
          viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTools.map((tool) => (
                <div
                  key={tool.id}
                  onClick={() => navigateTo(tool.toolId)}
                  className="group bg-[#121A2D] hover:bg-[#172139] border border-slate-800 hover:border-cyan-500/60 rounded-2xl p-5 transition cursor-pointer shadow-lg hover:shadow-cyan-500/10 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {tool.category}
                      </span>
                      {tool.badge && (
                        <span className="px-2 py-0.5 rounded text-[9px] font-extrabold bg-violet-500/20 text-violet-300 border border-violet-500/40">
                          {tool.badge}
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-white group-hover:text-cyan-400 transition-colors">
                        {tool.name}
                      </h3>
                      <p className="text-xs text-[#A6B2C8] mt-1.5 leading-relaxed">
                        {tool.description}
                      </p>
                    </div>

                    {/* Feature chips */}
                    <div className="flex flex-wrap gap-1 pt-1">
                      {tool.features.slice(0, 2).map((f) => (
                        <span
                          key={f}
                          className="text-[9px] px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800"
                        >
                          • {f}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-cyan-400 font-bold group-hover:underline">
                      Launch Tool
                    </span>
                    <span className="text-slate-500 text-[10px] uppercase font-mono">
                      {tool.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTools.map((tool) => (
                <div
                  key={tool.id}
                  onClick={() => navigateTo(tool.toolId)}
                  className="group bg-[#121A2D] hover:bg-[#172139] border border-slate-800 hover:border-cyan-500/60 rounded-xl p-4 transition cursor-pointer shadow-md flex items-center justify-between"
                >
                  <div className="space-y-1 pr-4">
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-sm text-white group-hover:text-cyan-400 transition-colors">
                        {tool.name}
                      </h3>
                      {tool.badge && (
                        <span className="px-1.5 py-0.2 rounded text-[8px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/40">
                          {tool.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#A6B2C8] line-clamp-1">
                      {tool.tagline}
                    </p>
                  </div>
                  <button className="px-3 py-1.5 rounded-lg bg-slate-800 text-cyan-400 hover:bg-cyan-500 hover:text-black font-bold text-xs shrink-0 transition">
                    Open
                  </button>
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="text-center py-16 bg-[#121A2D] rounded-2xl border border-slate-800 space-y-3">
            <h3 className="font-bold text-white text-base">No Matching Tools Found</h3>
            <p className="text-xs text-[#A6B2C8]">
              Try adjusting your search query or reset the category filter.
            </p>
            <button
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
              }}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
